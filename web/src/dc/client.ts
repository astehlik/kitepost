import { MessageStore } from './message-store';
import { getLanguage, t, type Key } from '../i18n';
import { ImapClient } from '../net/imap';
import { SmtpClient, SmtpError } from '../net/smtp';
import { BridgeBlocked, RelayNotAllowed } from '../net/tlssocket';
import { LocalBridgeDown, viaBridge, type Bridges } from '../net/route';
import { Store } from '../store';
import { relayFromCore, type BackupProfile } from './backup';
import { backupFileName, buildBackup, loginParams } from './backup-export';
import {
  generateKeypair,
  importKeypair,
  mergedKeyInfo,
  parseMessage,
  publicKeyInfo,
  renderMessage,
  type AttachmentData,
  type OutgoingMessage,
  type ParsedMessage,
} from '../wasm';
import { avatarBase64, avatarDataUrl, avatarHeader, parseAvatarHeader } from './avatar';
import { buildContactInvite, buildGroupInvite, parseInvite, type Invite } from './invite';
import { makeVcard, type VcardContact } from './vcard';
import {
  attachmentData,
  deleteOrphans,
  deleteUnused,
  isNew,
  describeWebxdc,
  readFile,
  storeAttachment,
  storeAttachments,
  type NewMessage,
} from './files';
import {
  byChatOrder,
  contactName,
  SELF_CHAT,
  type Attachment,
  type AuthToken,
  type BobState,
  type Chat,
  type Config,
  type Contact,
  type Message,
  type Relay,
  type ServerUid,
  type WebxdcRecord,
} from './types';
import webxdcApps from 'virtual:webxdc-apps';
import {
  isWebxdc,
  matchApp,
  MAX_UPDATE_SIZE,
  parseStatusUpdates,
  statusUpdate,
  webxdcSelfAddr,
  type StatusUpdate,
  type WebxdcApp,
} from './webxdc';
import { inflateStream } from './zip';
import { mediaHeaders, mediaInfo, type MediaInfo } from './media-headers';
import {
  bEncode,
  FALLBACK_ICE_SERVERS,
  iceServersFromMetadata,
  isCall,
  isStale,
  type CallMessage,
  type IceServer,
} from './calls';

const RESEND_AVATAR_MS = 14 * 86_400_000;
/** How often a relay is tried again while the bridge on this computer does not answer. */
const LOCAL_BRIDGE_RETRY = 5000;
/** Core's body text of a call, for clients without calls. */
const CALL_PLACEHOLDER = "[This is a 'Call'. The sender uses an experiment not supported on your version yet]";

export function createId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function createMid(): string {
  return `${crypto.randomUUID()}@localhost`;
}

// Core puts this before edited text for other mail clients and removes it on receipt.
const EDITED_PREFIX = '✏️';

function stripMid(v: string | undefined): string {
  return (v ?? '').trim().replace(/^<|>$/g, '');
}

function cleanName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 100);
}

/** Like core's save_copy_in_self_talk(), which refuses copies; notes to self already are in "Saved messages". */
export function savable(m: Message): boolean {
  return !m.info && !m.call && !m.savedFrom && m.chatId !== SELF_CHAT && m.id.includes('@');
}

/** Like Android's handleDeleteMessages(): own sent messages in a chat that can send, but not in "Saved messages". */
export function canDeleteForAll(chat: Chat, msgs: Message[]): boolean {
  return (
    !chat.left &&
    !chat.isRequest &&
    chat.type !== 'self' &&
    msgs.every(m => m.from === 'self' && !m.info && m.id.includes('@'))
  );
}

/** Like core's resend_msgs(): own messages that are not info messages, in a chat that can send. */
export function canResend(chat: Chat, msgs: Message[]): boolean {
  return !chat.left && !chat.isRequest && msgs.length > 0 && msgs.every(m => m.from === 'self' && !m.info && !m.call);
}

/** Like core's send_edit_request(): own text messages only. */
export function canEdit(chat: Chat, m: Message): boolean {
  return m.from === 'self' && !m.info && !!m.text && m.id.includes('@') && !chat.left;
}

/** Like core's is_pinnable(): a failed message did not reach everyone, pinning it raises wrong expectations. */
export function pinnable(m: Message): boolean {
  return !m.info && !m.call && m.state !== 'failed' && m.state !== 'pending' && m.id.includes('@');
}

function ephemeralTimer(p: ParsedMessage): number {
  const v = Number(p.headers['ephemeral-timer']);
  return Number.isInteger(v) && v > 0 && v < 2 ** 32 ? v : 0;
}

/** "5 minutes", "1 week" … in the UI language, in the largest unit that fits exactly. */
export function formatDuration(seconds: number): string {
  const units: [Intl.NumberFormatOptions['unit'], number][] = [
    ['year', 31_536_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  const [unit, size] = units.find(([, s]) => seconds % s === 0) ?? ['second', 1];
  return new Intl.NumberFormat(getLanguage(), { style: 'unit', unit, unitDisplay: 'long' }).format(seconds / size);
}

/** Like core's sanitize_bidi_characters(): no direction overrides in texts that apps set. */
function withoutBidi(text: string): string {
  return text.replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
}

function addrEq(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>(resolve => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

const SMTP_RETRY_DELAYS = [5_000, 15_000, 30_000, 60_000];
/** Core's MAX_RELAYS. */
export const MAX_RELAYS = 5;
/** Core's KEYUPDATE_CHUNK_CONTACTS, KEYUPDATE_MAX_RECIPIENTS and KEYUPDATE_MAX_SILENCE. */
const KEYUPDATE_CHUNK = 200;
const KEYUPDATE_MAX_RECIPIENTS = 5000;
const KEYUPDATE_MAX_SILENCE = 3 * 365 * 86_400_000;

type HandshakeResult = 'done' | 'ignore' | 'propagate';
/** Core's QrTokenData in src/sync.rs. */
type QrTokenData = { invitenumber?: unknown; auth?: unknown; grpid?: unknown };

export interface SetupParams {
  addr: string;
  password: string;
  displayName: string;
  bridges: Bridges;
}

let leaving = false;
addEventListener('beforeunload', () => {
  leaving = true;
});
addEventListener('pageshow', () => {
  leaving = false;
});

export class DcClient extends EventTarget {
  contacts = new Map<string, Contact>();
  chats = new Map<string, Chat>();
  messages = new Map<string, Message[]>();
  private tokens = new Map<string, AuthToken>();
  private bob = new Map<string, BobState>();
  private seen = new Set<string>();
  /** UIDs per relay address that still need `\Seen` or deleting on the server. */
  private seenQueue = new Map<string, Set<number>>();
  /** Read receipts not sent yet: to a contact's fingerprint, or to the own devices for ''. */
  private mdnQueue: { to: string; mids: string[] }[] = [];
  private mdnFlush?: Promise<void>;
  private deleteQueue = new Map<string, Set<number>>();
  private ephemeralTimeout: ReturnType<typeof setTimeout> | undefined;
  private current: ServerUid | undefined;
  private receiving: Promise<unknown> = Promise.resolve();
  private abort: AbortController | undefined;
  private loops = new Map<string, AbortController>();
  private wakers = new Set<() => void>();
  private webxdcRecords = new Map<string, Promise<WebxdcRecord>>();
  private webxdcWrites: Promise<unknown> = Promise.resolve();
  private webxdcMatches = new Map<string, Promise<WebxdcApp | undefined>>();
  private webxdcSending = new Map<string, Promise<void>>();
  /** Instances with own updates that still have to be sent. */
  private webxdcQueue = new Set<string>();
  /** TURN servers per relay address from IMAP METADATA, like core's ServerMetadata.ice_servers. */
  private turn = new Map<string, { expires: number; servers: IceServer[] }>();
  status = 'offline';

  private constructor(
    private store: Store,
    public config: Config,
    private msgStore: MessageStore,
  ) {
    super();
  }

  static async setup(store: Store, p: SetupParams): Promise<DcClient> {
    const addr = p.addr.trim().toLowerCase();
    const domain = addr.split('@')[1];
    const imap = await viaBridge(p.bridges, domain, url => ImapClient.connect(url, domain));
    try {
      // On chatmail relays the first login creates the account.
      await imap.login(addr, p.password);
    } finally {
      imap.close();
    }
    const keys = generateKeypair(addr, [addr]);
    const config: Config = {
      addr,
      password: p.password,
      imapHost: domain,
      smtpHost: domain,
      displayName: cleanName(p.displayName),
      secretKey: keys.secret,
      publicKey: keys.public,
      fingerprint: keys.fingerprint,
      inviteNumber: createId(),
      uidValidity: 0,
      lastUid: 0,
      bridges: p.bridges,
      addedAt: Math.floor(Date.now() / 1000),
    };
    await store.put('config', config);
    const client = new DcClient(store, config, MessageStore.empty(store));
    await client.selfChat();
    return client;
  }

  static async importBackup(store: Store, b: BackupProfile, bridges: Bridges): Promise<DcClient> {
    const imap = await viaBridge(bridges, b.host, url => ImapClient.connect(url, b.host));
    try {
      await imap.login(b.addr, b.password);
    } finally {
      imap.close();
    }
    const config: Config = {
      addr: b.addr,
      password: b.password,
      imapHost: b.host,
      smtpHost: b.host,
      displayName: cleanName(b.displayName),
      avatar: b.avatar,
      secretKey: b.secretKey,
      publicKey: b.publicKey,
      fingerprint: b.fingerprint,
      inviteNumber: b.inviteNumber ?? createId(),
      uidValidity: b.uidValidity,
      lastUid: b.lastUid,
      bridges,
      bccSelf: true,
      secured: true,
      addedAt: b.addedAt,
      relays: b.extraRelays,
      removedRelays: b.removedRelays,
    };
    for (const c of b.contacts) await store.put(`contact/${c.fingerprint}`, c);
    for (const c of b.chats) await store.put(`chat/${c.id}`, c);
    const messages: Message[] = [];
    for (const m of b.messages) messages.push(await storeAttachments(store, m));
    await MessageStore.empty(store).putAll(messages);
    for (const t of b.tokens) await store.put(`token/${t.token}`, t);
    for (const [id, updates] of Object.entries(b.webxdc))
      await store.put(`webxdc/${id}`, { updates, unsent: [] } satisfies WebxdcRecord);
    await store.put('seen', b.seen);
    await store.put('config', config);
    return (await DcClient.load(store))!;
  }

  /** `progress` gets the share of the messages read so far. */
  static async load(store: Store, progress?: (share: number) => void): Promise<DcClient | undefined> {
    const config = await store.get<Config & { bridgeUrl?: string }>('config');
    if (!config) return undefined;
    if (config.bridgeUrl !== undefined) {
      config.bridges = { server: config.bridgeUrl };
      delete config.bridgeUrl;
      await store.put('config', config);
    }
    const { messages: msgStore, list: stored } = await MessageStore.load(store, progress);
    const c = new DcClient(store, config, msgStore);
    for (const { value } of await store.list<Contact>('contact/')) c.contacts.set(value.fingerprint, value);
    for (const { value } of await store.list<Chat>('chat/')) c.chats.set(value.id, value);
    for (const { value } of await store.list<AuthToken>('token/')) c.tokens.set(value.token, value);
    for (const { value } of await store.list<BobState>('bob/')) c.bob.set(value.id, value);
    // One record per message, before they were kept in blocks; the blocks are written before the old records go.
    const single: Message[] = [];
    for (let { value } of await store.list<NewMessage>('msg/', progress)) {
      // Attachments stored inside the message before they had their own records.
      if (value.attachments.some(isNew)) value = await storeAttachments(store, value, false);
      if (!msgStore.has(value)) single.push(value as Message);
    }
    if (single.length) await msgStore.putAll(single);
    await store.deleteAll('msg/');
    for (const m of [...stored, ...single]) {
      const list = c.messages.get(m.chatId) ?? [];
      list.push(m);
      c.messages.set(m.chatId, list);
      c.seen.add(m.id);
    }
    for (const list of c.messages.values()) list.sort(byChatOrder);
    // Archives stored before attachments kept their webxdc name.
    const unnamed = [...c.messages.values()]
      .flat()
      .filter(m => m.attachments.some(a => isWebxdc(a.filename) && !a.webxdc));
    for (const m of unnamed)
      for (const a of m.attachments) {
        const data = isWebxdc(a.filename) && !a.webxdc ? await readFile(store, a) : undefined;
        if (data) a.webxdc = await describeWebxdc(data, a.filename);
      }
    if (unnamed.length) await msgStore.putAll(unnamed);
    await deleteOrphans(store, c.messages.values());
    for (const key of await store.keys('webxdc/'))
      if (!c.messageById(key.slice('webxdc/'.length))) await store.delete(key);
    c.webxdcQueue = new Set((await store.get<string[]>('webxdcQueue')) ?? []);
    for (const id of (await store.get<string[]>('seen')) ?? []) c.seen.add(id);
    for (const key of ['seenQueue', 'deleteQueue'] as const) {
      // Before several relays, the queue was a list for the own address.
      const stored = await store.get<number[] | Record<string, number[]>>(key);
      const byRelay = Array.isArray(stored) ? { [config.addr]: stored } : (stored ?? {});
      for (const [addr, uids] of Object.entries(byRelay)) c[key].set(addr, new Set(uids));
    }
    c.mdnQueue = (await store.get<typeof c.mdnQueue>('mdnQueue')) ?? [];
    // Postmännche has no contact list to start a chat with oneself, so "Saved messages" always exists.
    await c.selfChat();
    return c;
  }

  private changed(what: string) {
    this.dispatchEvent(new CustomEvent('change', { detail: what }));
  }

  private setStatus(s: string) {
    this.status = s;
    this.changed('status');
  }

  /** The profile's addresses that cannot be reached because the bridge on this computer does not answer. */
  readonly localBridgeDown = new Set<string>();

  private setLocalBridgeDown(addr: string, down: boolean) {
    if (down === this.localBridgeDown.has(addr)) return;
    if (down) this.localBridgeDown.add(addr);
    else this.localBridgeDown.delete(addr);
    this.changed('localBridge');
  }

  // ---------------------------------------------------------------- persistence

  private async saveContact(c: Contact) {
    this.contacts.set(c.fingerprint, c);
    await this.store.put(`contact/${c.fingerprint}`, c);
  }

  private async saveChat(c: Chat) {
    this.chats.set(c.id, c);
    await this.store.put(`chat/${c.id}`, c);
    this.changed('chats');
  }

  private async saveMessage(m: Message) {
    const list = this.messages.get(m.chatId) ?? [];
    const idx = list.findIndex(x => x.id === m.id);
    if (idx >= 0) list[idx] = m;
    else {
      m = { ...m, addedAt: m.addedAt ?? Date.now() };
      list.push(m);
      list.sort(byChatOrder);
    }
    this.messages.set(m.chatId, list);
    this.seen.add(m.id);
    await this.msgStore.put(m);
    this.changed(`messages:${m.chatId}`);
    if (m.ephemeralAt) this.scheduleEphemeral();
  }

  /** Replaces stored messages of one chat with one write per record and one change event. */
  private async replaceMessages(chatId: string, ms: Message[]) {
    if (!ms.length) return;
    const list = this.messages.get(chatId) ?? [];
    const index = new Map(list.map((m, i) => [m.id, i]));
    for (const m of ms) {
      const i = index.get(m.id);
      if (i !== undefined) list[i] = m;
    }
    await this.msgStore.putAll(ms);
    this.changed(`messages:${chatId}`);
    if (ms.some(m => m.ephemeralAt)) this.scheduleEphemeral();
  }

  private ephemeralFields(p: ParsedMessage, own: boolean): Partial<Message> {
    const timer = ephemeralTimer(p);
    if (!timer) return {};
    return {
      ephemeralTimer: timer,
      // Own messages from other devices count as seen, like core's OutDelivered.
      ephemeralAt: own ? Date.now() + timer * 1000 : undefined,
      serverUid: this.current,
    };
  }

  private async markSeen(mid: string) {
    this.seen.add(mid);
    const extra = [...this.seen].filter(id => !this.messageById(id)).slice(-2000);
    await this.store.put('seen', extra);
  }

  private async saveConfig() {
    await this.store.put('config', this.config);
  }

  /** All addresses of the profile, like core's get_self_addrs(); the first one sends. */
  selfAddrs(): string[] {
    return [this.config.addr, ...(this.config.relays ?? []).map(r => r.addr)];
  }

  isSelfAddr(addr: string): boolean {
    return this.selfAddrs().some(a => addrEq(a, addr));
  }

  /** The server that one of the profile's addresses is reached at. */
  relayHost(addr: string): string | undefined {
    return this.mailbox(addr)?.host;
  }

  private imap(host: string) {
    const c = this.config;
    return viaBridge(c.bridges, host, url => ImapClient.connect(url, host));
  }

  private smtp(host: string) {
    const c = this.config;
    return viaBridge(c.bridges, host, url => SmtpClient.connect(url, host));
  }

  /** Uses the bridge on the user's computer for the relays that the server's bridge does not connect to. */
  async setLocalBridge(url: string | undefined) {
    this.config.bridges = { ...this.config.bridges, local: url };
    await this.saveConfig();
    this.changed('config');
    for (const loop of this.loops.values()) loop.abort();
    this.loops.clear();
    this.startLoops();
  }

  /** The login and INBOX state of one of the profile's relays. */
  private mailbox(addr: string): Relay | undefined {
    const c = this.config;
    if (addrEq(addr, c.addr)) {
      return {
        addr: c.addr,
        password: c.password,
        host: c.imapHost,
        addedAt: c.addedAt ?? 0,
        get uidValidity() {
          return c.uidValidity;
        },
        set uidValidity(v) {
          c.uidValidity = v;
        },
        get lastUid() {
          return c.lastUid;
        },
        set lastUid(v) {
          c.lastUid = v;
        },
      };
    }
    return c.relays?.find(r => addrEq(r.addr, addr));
  }

  /** Queues `at` for `\Seen` or deletion if its mailbox still has the same UIDs. */
  private queueUid(queue: Map<string, Set<number>>, at: ServerUid): boolean {
    const box = this.mailbox(at.relay ?? this.config.addr);
    if (!box || box.uidValidity !== at.validity) return false;
    const uids = queue.get(box.addr) ?? new Set();
    uids.add(at.uid);
    queue.set(box.addr, uids);
    return true;
  }

  private async saveQueue(key: 'seenQueue' | 'deleteQueue') {
    await this.store.put(key, Object.fromEntries([...this[key]].map(([addr, uids]) => [addr, [...uids]])));
  }

  /** The bytes of an attachment, undefined if they are gone. */
  async attachmentBlob(a: Attachment): Promise<Blob | undefined> {
    const data = await readFile(this.store, a);
    return data && new Blob([data as BlobPart], { type: a.mime });
  }

  /** Records the size of an image or video that was stored without one. */
  async setMediaSize(m: Message, file: string, width: number, height: number) {
    const current = this.messageById(m.id);
    if (!current?.attachments.some(a => a.file === file && !a.width)) return;
    await this.saveMessage({
      ...current,
      attachments: current.attachments.map(a => (a.file === file ? { ...a, width, height } : a)),
    });
  }

  private async deleteFiles(dropped: Message[]) {
    await deleteUnused(
      this.store,
      dropped.flatMap(m => m.attachments),
      this.messages.values(),
    );
    for (const m of dropped.filter(m => m.attachments.some(a => isWebxdc(a.filename)))) await this.dropWebxdc(m);
  }

  private messageById(id: string): Message | undefined {
    for (const list of this.messages.values()) {
      const m = list.find(x => x.id === id);
      if (m) return m;
    }
    return undefined;
  }

  private async addInfo(chatId: string, text: string) {
    await this.saveMessage({
      id: `info-${createId()}`,
      chatId,
      from: 'self',
      text,
      timestamp: Date.now(),
      state: 'received',
      info: true,
      attachments: [],
      reactions: {},
    });
  }

  // ---------------------------------------------------------------- contacts & chats

  contactName(fp: string): string {
    if (fp === 'self') return this.config.displayName || t('me');
    const c = this.contacts.get(fp);
    return c ? contactName(c) : fp.slice(0, 8);
  }

  /** Resolves when the changes made so far are stored. */
  saved(): Promise<void> {
    return this.store.settled();
  }

  /** An empty nickname shows the contact's own name again, like core's Contact::set_name(). */
  async setNickname(fp: string, nickname: string) {
    const c = this.contacts.get(fp);
    if (!c) throw new Error('unknown contact');
    const name = cleanName(nickname);
    if (name === (c.nickname ?? '')) return;
    await this.saveContact({ ...c, nickname: name || undefined });
    this.changed('contacts');
    if (this.config.bccSelf)
      await this.sendSync({ AlterChat: { id: { ContactFingerprint: fp }, action: { Rename: name } } });
  }

  private async upsertContact(fp: string, addr: string, key: string, name?: string): Promise<Contact> {
    const existing = this.contacts.get(fp);
    const info = existing?.publicKey ? mergedKeyInfo(addr, existing.publicKey, key) : publicKeyInfo(addr, key);
    if (info.fingerprint !== fp) throw new Error('fingerprint mismatch');
    const contact: Contact = {
      ...existing,
      fingerprint: fp,
      addr: addr.toLowerCase(),
      name: name !== undefined && cleanName(name) ? cleanName(name) : (existing?.name ?? ''),
      publicKey: info.key,
      relays: info.relays?.length ? info.relays : [addr.toLowerCase()],
      verified: existing?.verified ?? false,
      blocked: existing?.blocked ?? false,
    };
    await this.saveContact(contact);
    return contact;
  }

  /** Like core's import_public_key() for a key that did not come with its owner's signature: only the key changes. */
  private async mergeKey(fp: string, key: string) {
    const c = this.contacts.get(fp);
    if (!c?.publicKey) return;
    const merged = await this.upsertContact(fp, c.addr, key).catch(e => console.warn('key not merged', fp, e));
    if (merged && merged.relays.join() !== c.relays.join()) this.changed('contacts');
  }

  /** "Saved messages", core's self-talk chat. */
  private async selfChat(): Promise<Chat> {
    const existing = this.chats.get(SELF_CHAT);
    if (existing) return existing;
    const chat: Chat = {
      id: SELF_CHAT,
      type: 'self',
      name: '',
      members: [],
      isRequest: false,
      left: false,
      lastActivity: Date.now(),
      createdAt: Date.now(),
      unread: 0,
    };
    await this.saveChat(chat);
    return chat;
  }

  /** Like core, messages from contacts with an accepted chat are not contact requests. */
  private isAccepted(c: Contact): boolean {
    const chat = this.chats.get(`c-${c.fingerprint}`);
    return c.verified || (!!chat && !chat.isRequest);
  }

  private async singleChat(fp: string, isRequest: boolean): Promise<Chat> {
    const id = `c-${fp}`;
    const existing = this.chats.get(id);
    if (existing) return existing;
    const chat: Chat = {
      id,
      type: 'single',
      name: '',
      contact: fp,
      members: [fp],
      isRequest,
      left: false,
      lastActivity: Date.now(),
      createdAt: Date.now(),
      unread: 0,
    };
    await this.saveChat(chat);
    return chat;
  }

  /** Like core's ChatId::create_for_contact(). */
  async chatWith(fp: string): Promise<string> {
    await this.unhide(fp);
    const chat = await this.singleChat(fp, false);
    if (chat.isRequest) await this.acceptChat(chat.id);
    return chat.id;
  }

  /** Sends a contact like core's make_vcard(): with the name it chose, its key and its profile picture. */
  async shareContact(chatId: string, fp: string) {
    const c = this.contacts.get(fp);
    if (!c?.publicKey) throw new Error('unknown contact');
    const card = makeVcard([
      { addr: c.addr, name: c.name, key: c.publicKey, photo: c.avatar && avatarBase64(c.avatar) },
    ]);
    let bin = '';
    for (const b of new TextEncoder().encode(card)) bin += String.fromCharCode(b);
    await this.sendText(chatId, '', { filename: 'vcard.vcf', mime: 'text/vcard', data_b64: btoa(bin) });
  }

  /**
   * Like core's import_vcard_contact(): returns the contact's fingerprint, or undefined for the own card.
   * A contact that is known already only gets the card's key merged, so a card cannot rename or readdress it.
   */
  async importVcardContact(card: VcardContact): Promise<string | undefined> {
    let info: ReturnType<typeof publicKeyInfo> | undefined;
    try {
      info = card.key ? publicKeyInfo(card.addr, card.key) : undefined;
    } catch {
      info = undefined;
    }
    if (!info?.can_encrypt) throw new Error(t('contact.cardNoKey'));
    if (info.fingerprint === this.config.fingerprint) return undefined;
    if (this.contacts.get(info.fingerprint)?.publicKey) {
      await this.mergeKey(info.fingerprint, card.key!);
      return info.fingerprint;
    }
    const c = await this.upsertContact(info.fingerprint, card.addr, card.key!, card.name);
    const avatar = card.photo ? avatarDataUrl(card.photo) : undefined;
    if (avatar) await this.saveContact({ ...c, avatar });
    this.changed('contacts');
    return info.fingerprint;
  }

  /** Like core's Contact::get_all(): contacts with an accepted chat first, then by last seen. */
  knownContacts(query = ''): Contact[] {
    const q = query.trim().toLowerCase();
    const hasChat = (c: Contact) => (this.chats.get(`c-${c.fingerprint}`)?.isRequest === false ? 1 : 0);
    return [...this.contacts.values()]
      .filter(c => c.publicKey && !c.blocked && !c.hidden && c.fingerprint !== this.config.fingerprint)
      .filter(c => !q || contactName(c).toLowerCase().includes(q) || c.addr.includes(q))
      .sort((a, b) => hasChat(b) - hasChat(a) || (b.lastSeen ?? 0) - (a.lastSeen ?? 0));
  }

  /** Like core's Contact::delete(): only on this device, and a contact that is still in a chat is hidden instead. */
  async deleteContact(fp: string) {
    const c = this.contacts.get(fp);
    if (!c) return;
    const inUse =
      [...this.chats.values()].some(ch => ch.members.includes(fp)) ||
      [...this.messages.values()].some(msgs => msgs.some(m => m.from === fp));
    if (inUse) {
      await this.saveContact({ ...c, hidden: true });
    } else {
      this.contacts.delete(fp);
      await this.store.delete(`contact/${fp}`);
    }
    this.changed('contacts');
  }

  private async unhide(fp: string) {
    const c = this.contacts.get(fp);
    if (c?.hidden) await this.saveContact({ ...c, hidden: undefined });
  }

  private groupByGrpid(grpid: string): Chat | undefined {
    return [...this.chats.values()].find(c => c.grpid === grpid);
  }

  chatTitle(chat: Chat): string {
    if (chat.type === 'self') return t('chat.saved');
    return chat.type === 'single' && chat.contact ? this.contactName(chat.contact) : chat.name;
  }

  /** Like core's set_profile_image(), unless the message is older than the one that set the current avatar. */
  private async applyAvatar(fp: string, header: string, ts: number) {
    const c = this.contacts.get(fp);
    const avatar = parseAvatarHeader(header);
    if (!c || avatar === undefined || ts < (c.avatarAt ?? 0)) return;
    await this.saveContact({ ...c, avatar: avatar ?? undefined, avatarAt: ts });
    this.changed('contacts');
  }

  private async updateLastSeen(c: Contact, ts: number) {
    if (ts <= (c.lastSeen ?? 0)) return;
    await this.saveContact({ ...(this.contacts.get(c.fingerprint) ?? c), lastSeen: ts });
    this.changed('contacts');
  }

  /** Like core's Contact::get_freshness(). */
  freshness(c: Contact): 'recent' | 'normal' | 'old' {
    if (!c.publicKey || c.blocked) return 'normal';
    const age = Date.now() - (c.lastSeen ?? 0);
    if (!c.lastSeen || age > 60 * 86_400_000) return 'old';
    return age <= 600_000 ? 'recent' : 'normal';
  }

  /** Pinned chats first, like core's chatlist; chats with blocked contacts stay hidden. */
  sortedChats(): Chat[] {
    const pinned = (c: Chat) => (c.visibility === 'pinned' ? 1 : 0);
    return [...this.chats.values()]
      .filter(c => !this.isBlockedChat(c))
      .sort((a, b) => pinned(b) - pinned(a) || b.lastActivity - a.lastActivity);
  }

  /** Archives, pins or resets a chat and tells the own other devices, like core's set_visibility(). */
  async setVisibility(chatId: string, visibility: Chat['visibility']) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error('unknown chat');
    await this.applyVisibility(chat, visibility);
    const id = this.syncId(chat);
    if (this.config.bccSelf && id) {
      await this.sendSync({
        AlterChat: {
          id,
          action: {
            SetVisibility: visibility === 'archived' ? 'Archived' : visibility === 'pinned' ? 'Pinned' : 'Normal',
          },
        },
      });
    }
  }

  private async applyVisibility(chat: Chat, visibility: Chat['visibility']) {
    chat.visibility = visibility;
    // Like core, archiving marks fresh messages as noticed, without read receipts.
    if (visibility === 'archived') chat.unread = 0;
    await this.saveChat(chat);
    if (visibility === 'archived') await this.startTimers(this.messages.get(chat.id) ?? []);
  }

  private contactByFingerprint(fp: string): Contact | undefined {
    return (
      this.contacts.get(fp) ?? [...this.contacts.values()].find(c => c.fingerprint.toUpperCase() === fp.toUpperCase())
    );
  }

  /** Like core's Chat::get_sync_id(). */
  private syncId(chat: Chat): Record<string, string> | undefined {
    if (chat.type === 'self') return { ContactFingerprint: this.config.fingerprint };
    if (chat.type === 'single' && chat.contact) return { ContactFingerprint: chat.contact };
    if (chat.grpid) return { Grpid: chat.grpid };
    return undefined;
  }

  private chatBySyncId(id: Record<string, unknown> | undefined): Chat | undefined {
    const fp = typeof id?.ContactFingerprint === 'string' ? id.ContactFingerprint.toUpperCase() : undefined;
    if (fp)
      return fp === this.config.fingerprint.toUpperCase()
        ? this.chats.get(SELF_CHAT)
        : [...this.chats.values()].find(c => c.type === 'single' && c.contact?.toUpperCase() === fp);
    return typeof id?.Grpid === 'string' ? this.groupByGrpid(id.Grpid) : undefined;
  }

  /** Like core's unarchive_if_not_muted(); Postmännche has no muting. */
  private unarchive(chat: Chat) {
    if (chat.visibility === 'archived') chat.visibility = undefined;
  }

  /** Like core's ChatId::accept_ext(): only accepting by the user syncs. */
  async acceptChat(chatId: string, sync = false) {
    const chat = this.chats.get(chatId);
    if (!chat?.isRequest) return;
    chat.isRequest = false;
    await this.saveChat(chat);
    const id = this.syncId(chat);
    if (sync && this.config.bccSelf && id) await this.sendSync({ AlterChat: { id, action: 'Accept' } });
  }

  isBlockedChat(chat: Chat): boolean {
    return chat.type === 'single' && !!chat.contact && !!this.contacts.get(chat.contact)?.blocked;
  }

  async blockChat(chatId: string) {
    const fp = this.chats.get(chatId)?.contact;
    if (fp) await this.setBlocked(fp, true);
  }

  blockedContacts(): Contact[] {
    return [...this.contacts.values()].filter(c => c.blocked).sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0));
  }

  /** Like core's contact::set_blocked(): the chat with the contact is hidden, not deleted, so unblocking brings it back. */
  async setBlocked(fp: string, blocked: boolean, sync = true) {
    const c = this.contactByFingerprint(fp);
    if (!c || c.blocked === blocked) return;
    await this.saveContact({ ...c, blocked });
    const chat = this.chats.get(`c-${c.fingerprint}`);
    if (chat && !blocked && chat.isRequest) await this.acceptChat(chat.id);
    this.changed('contacts');
    this.changed('chats');
    if (sync && this.config.bccSelf) {
      await this.sendSync({
        AlterChat: { id: { ContactFingerprint: c.fingerprint }, action: blocked ? 'Block' : 'Unblock' },
      });
    }
  }

  /** Like core's ChatId::delete(): here and, through a sync message, on the own other devices. */
  async deleteChat(chatId: string) {
    const chat = this.chats.get(chatId);
    if (!chat || chat.type === 'self') return;
    const id = this.syncId(chat);
    await this.removeChat(chatId);
    if (this.config.bccSelf && id) await this.sendSync({ AlterChat: { id, action: 'Delete' } });
  }

  private async removeChat(chatId: string) {
    const msgs = this.messages.get(chatId) ?? [];
    await this.msgStore.deleteChat(chatId);
    this.messages.delete(chatId);
    await this.deleteFiles(msgs);
    this.chats.delete(chatId);
    await this.store.delete(`chat/${chatId}`);
    this.changed('chats');
  }

  /** The user has seen the chat up to the message `upTo`, and so every message before it. */
  async markRead(chatId: string, upTo: string) {
    const list = this.messages.get(chatId) ?? [];
    const seen = () => list.slice(0, list.findIndex(m => m.id === upTo) + 1);
    if (!seen().length) return;
    await this.startTimers(seen());
    const chat = this.chats.get(chatId);
    const unread = Math.min(
      chat?.unread ?? 0,
      list.slice(seen().length).filter(m => m.from !== 'self' && !m.info).length,
    );
    if (chat && chat.unread !== unread) {
      chat.unread = unread;
      await this.saveChat(chat);
    }
    const read = seen().filter(m => m.unseenUid);
    for (const m of read) this.queueUid(this.seenQueue, m.unseenUid!);
    await this.replaceMessages(
      chatId,
      read.map(m => ({ ...m, unseenUid: undefined, wantsMdn: undefined })),
    );
    if (!read.length) return;
    await this.saveQueue('seenQueue');
    this.poke();

    // Like core's markseen_msgs(): a receipt to each sender who asked for one, copied to the own
    // devices, and for the rest a receipt to self only, because other devices learn about read
    // messages from receipts, not from IMAP flags.
    const bySender = new Map<Contact, string[]>();
    const rest: string[] = [];
    for (const m of read) {
      const sender = this.contacts.get(m.from);
      if (this.readReceipts && m.wantsMdn && !chat?.isRequest && sender?.publicKey && !sender.blocked) {
        bySender.set(sender, [...(bySender.get(sender) ?? []), m.id]);
      } else {
        rest.push(m.id);
      }
    }
    for (const [sender, mids] of bySender) this.mdnQueue.push({ to: sender.fingerprint, mids });
    if (this.config.bccSelf && rest.length) this.mdnQueue.push({ to: '', mids: rest });
    await this.store.put('mdnQueue', this.mdnQueue);
    await this.flushMdns();
  }

  /** Sends the queued read receipts; the IMAP loop calls it again, so failed ones go out later. */
  private flushMdns(): Promise<void> {
    this.mdnFlush ??= this.sendQueuedMdns().finally(() => {
      this.mdnFlush = undefined;
    });
    return this.mdnFlush;
  }

  private async sendQueuedMdns() {
    while (this.mdnQueue.length) {
      const { to, mids } = this.mdnQueue[0];
      const contact = to ? this.contacts.get(to) : undefined;
      try {
        if (!to) await this.sendSelfMdn(mids);
        else if (contact?.publicKey && !contact.blocked) await this.sendMdn(contact, mids);
      } catch (e) {
        if (!leaving) console.warn('MDN failed', e);
        return;
      }
      this.mdnQueue.shift();
      await this.store.put('mdnQueue', this.mdnQueue);
    }
  }

  get readReceipts(): boolean {
    return this.config.readReceipts !== false;
  }

  get notifyDetails(): 'all' | 'sender' | 'none' {
    return this.config.notifyDetails ?? 'all';
  }

  async setNotifyDetails(v: 'all' | 'sender' | 'none') {
    this.config.notifyDetails = v === 'all' ? undefined : v;
    await this.saveConfig();
  }

  async setReadReceipts(on: boolean) {
    this.config.readReceipts = on;
    await this.saveConfig();
  }

  private async sendMdn(to: Contact, mids: string[]) {
    await this.send(
      {
        to: [{ name: to.name, addr: to.addr }],
        subject: 'Receipt Notification',
        text: '',
        mdn_for: mids,
        headers: [
          { name: 'Auto-Submitted', value: 'auto-replied', kind: 'raw' },
          { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        ],
        encryption: { kind: 'asymmetric', keys: [to.publicKey] },
        attach_pubkey: false,
        sign: true,
        compress: true,
        from_name: '',
      },
      to.relays,
      true,
    );
  }

  /** Another device read these messages and already set `\Seen` on the server. */
  private async readElsewhere(mids: string[]) {
    const ids = new Set(mids);
    for (const [chatId, list] of this.messages) {
      const lastRead = list.findLastIndex(m => ids.has(m.id));
      if (lastRead < 0) continue;
      for (const m of list.slice(0, lastRead + 1)) {
        if (m.unseenUid) await this.saveMessage({ ...m, unseenUid: undefined });
      }
      await this.startTimers(list.slice(0, lastRead + 1));
      const chat = this.chats.get(chatId);
      const unread = list.slice(lastRead + 1).filter(m => m.from !== 'self' && !m.info).length;
      if (chat && chat.unread !== unread) await this.saveChat({ ...chat, unread });
    }
  }

  private async sendSelfMdn(mids: string[]) {
    await this.send(
      {
        to: [{ name: '', addr: this.config.addr }],
        subject: 'Receipt Notification',
        text: '',
        mdn_for: mids,
        headers: [
          { name: 'Auto-Submitted', value: 'auto-replied', kind: 'raw' },
          { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        ],
        encryption: { kind: 'asymmetric', keys: [] },
        attach_pubkey: false,
        sign: true,
        compress: true,
        from_name: '',
      },
      [],
      true,
    );
  }

  isRemembered(): Promise<boolean> {
    return this.store.isRemembered();
  }

  /** Keeps the storage key in this browser so the next start skips the passphrase. */
  async setRemembered(on: boolean) {
    if (on) await this.store.remember();
    else await this.store.forget();
  }

  /** Exports the profile for Delta Chat's "Restore from backup"; from then on both devices use it. */
  async exportBackup(): Promise<{ blob: Blob; filename: string }> {
    const blob = await buildBackup({
      config: this.config,
      contacts: [...this.contacts.values()],
      chats: [...this.chats.values()],
      messages: [...this.messages.values()].flat().filter(m => !m.id.startsWith('pending-')),
      tokens: [...this.tokens.values()],
      readFile: a => readFile(this.store, a),
      webxdcUpdates: async m => (await this.webxdcRecord(m.id)).updates,
    });
    if (!this.config.bccSelf) {
      this.config.bccSelf = true;
      await this.saveConfig();
    }
    return { blob, filename: backupFileName(this.config.fingerprint) };
  }

  get foreignKeyWarning(): boolean {
    return (this.config.foreignKeyAt ?? 0) > (this.config.foreignKeyHiddenAt ?? 0);
  }

  async hideForeignKeyWarning() {
    this.config.foreignKeyHiddenAt = Date.now();
    await this.saveConfig();
    this.changed('config');
  }

  async markSecured() {
    if (this.config.secured) return;
    this.config.secured = true;
    await this.saveConfig();
    this.changed('config');
  }

  /** Like core's set_config(Displayname): here and, through a sync message, on the own other devices. */
  async setDisplayName(name: string, sync = true) {
    const clean = cleanName(name);
    if (clean === this.config.displayName) return;
    this.config.displayName = clean;
    await this.saveConfig();
    this.changed('config');
    if (sync && this.config.bccSelf) await this.sendSync({ Config: { key: 'Displayname', val: clean } });
  }

  /** Like core's set_config(Selfavatar): here and, through a sync message, on the own other devices. */
  async setAvatar(dataUrl: string | undefined, sync = true) {
    if (dataUrl === this.config.avatar) return;
    this.config.avatar = dataUrl;
    this.config.avatarChangedAt = Date.now();
    await this.saveConfig();
    this.changed('config');
    if (sync && this.config.bccSelf)
      await this.sendSync({ Config: { key: 'Selfavatar', val: dataUrl ? avatarBase64(dataUrl) : '' } });
  }

  /** Like core's shall_attach_selfavatar(): after a change, and to every contact again after 14 days. */
  private avatarHeaders(contacts: Contact[]): OutgoingMessage['headers'] {
    const due = Math.max(this.config.avatarChangedAt ?? 0, Date.now() - RESEND_AVATAR_MS);
    if (!contacts.some(c => (this.contacts.get(c.fingerprint)?.avatarSentAt ?? 0) < due)) return [];
    return [{ name: 'Chat-User-Avatar', value: avatarHeader(this.config.avatar), kind: 'raw' }];
  }

  private async markAvatarSent(contacts: Contact[]) {
    const now = Date.now();
    for (const { fingerprint } of contacts) {
      const c = this.contacts.get(fingerprint);
      if (c) await this.saveContact({ ...c, avatarSentAt: now });
    }
  }

  // ---------------------------------------------------------------- invites

  async inviteLink(chatId?: string): Promise<string> {
    const chat = chatId ? this.chats.get(chatId) : undefined;
    const grpid = chat?.type === 'group' && chat.grpid ? chat.grpid : '';
    const token = createId();
    const t: AuthToken = { token, grpid, created: Date.now() };
    this.tokens.set(token, t);
    await this.store.put(`token/${token}`, t);
    const { fingerprint, addr, displayName, inviteNumber } = this.config;
    // Like core's sync_qr_code_tokens(): the other devices answer the invite too.
    if (this.config.bccSelf) {
      this.sendSync({ AddQrToken: { invitenumber: inviteNumber, auth: token, grpid: grpid || null } }).catch(e =>
        console.warn('token sync failed', e),
      );
    }
    return grpid
      ? buildGroupInvite(fingerprint, addr, displayName, inviteNumber, token, grpid, chat!.name)
      : buildContactInvite(fingerprint, addr, displayName, inviteNumber, token);
  }

  async joinInvite(link: string): Promise<string> {
    const invite = parseInvite(link);
    if (invite.fingerprint === this.config.fingerprint) throw new Error(t('error.ownInvite'));
    const known = this.contacts.get(invite.fingerprint);
    await this.unhide(invite.fingerprint);
    if (!known) {
      await this.saveContact({
        fingerprint: invite.fingerprint,
        addr: invite.addrs[0],
        name: cleanName(invite.name),
        publicKey: '',
        relays: invite.addrs,
        verified: false,
        blocked: false,
      });
    }
    let chat: Chat;
    if (invite.group) {
      const existing = this.groupByGrpid(invite.group.grpid);
      if (existing && !existing.left) return existing.id;
      chat = existing ?? {
        id: `g-${createId()}`,
        type: 'group',
        name: cleanName(invite.group.name),
        grpid: invite.group.grpid,
        members: [invite.fingerprint],
        isRequest: false,
        left: false,
        lastActivity: Date.now(),
        createdAt: Date.now(),
        unread: 0,
      };
      await this.saveChat(chat);
    } else {
      chat = await this.singleChat(invite.fingerprint, false);
      if (chat.isRequest) await this.acceptChat(chat.id);
    }

    const state: BobState = { id: createId(), invite, chatId: chat.id, stage: 'pubkey', created: Date.now() };
    if (known?.publicKey && invite.addrs.every(a => known.relays.includes(a))) {
      await this.sendRequestWithAuth(invite, known);
      state.stage = 'confirm';
    } else if (invite.v3) {
      await this.send(
        {
          to: [],
          subject: 'Secure-Join',
          text: 'Secure-Join',
          headers: [
            { name: 'Secure-Join', value: 'vc-request-pubkey', kind: 'raw' },
            { name: 'Secure-Join-Auth', value: invite.auth, kind: 'text' },
          ],
          encryption: { kind: 'symmetric', secret: `securejoin/${invite.fingerprint}/${invite.auth}` },
          attach_pubkey: false,
          sign: false,
          compress: false,
          from_name: '',
        },
        invite.addrs,
      );
    } else {
      await this.send(
        {
          to: [{ name: '', addr: invite.addrs[0] }],
          subject: 'Message from Delta Chat',
          text: 'Secure-Join: vc-request',
          headers: [
            { name: 'Chat-Version', value: '1.0', kind: 'raw' },
            { name: 'Secure-Join', value: 'vc-request', kind: 'raw' },
            { name: 'Secure-Join-Invitenumber', value: invite.invitenumber, kind: 'text' },
          ],
          encryption: { kind: 'none' },
          attach_pubkey: true,
          sign: false,
          compress: false,
          wrap_multipart_mixed: true,
          from_name: '',
        },
        invite.addrs,
      );
    }
    this.bob.set(state.id, state);
    await this.store.put(`bob/${state.id}`, state);
    await this.addInfo(chat.id, t('info.connecting', { name: invite.name || invite.addrs[0] }));
    return chat.id;
  }

  private async sendRequestWithAuth(invite: Invite, alice: Contact) {
    const headers: OutgoingMessage['headers'] = [
      { name: 'Chat-Version', value: '1.0', kind: 'raw' },
      { name: 'Secure-Join', value: 'vc-request-with-auth', kind: 'raw' },
      { name: 'Secure-Join-Auth', value: invite.auth, kind: 'text' },
      { name: 'Secure-Join-Fingerprint', value: this.config.fingerprint, kind: 'raw' },
    ];
    if (invite.group) headers.push({ name: 'Secure-Join-Group', value: invite.group.grpid, kind: 'text' });
    const avatar = this.avatarHeaders([alice]);
    await this.send(
      {
        to: [{ name: alice.name, addr: alice.addr }],
        subject: 'Secure-Join',
        text: 'Secure-Join: vc-request-with-auth',
        headers: [...headers, ...avatar],
        gossip: [{ addr: alice.addr, key: alice.publicKey }],
        encryption: { kind: 'asymmetric', keys: [alice.publicKey] },
        attach_pubkey: true,
        sign: true,
        compress: false,
      },
      alice.relays,
    );
    if (avatar.length) await this.markAvatarSent([alice]);
  }

  private async sendHandshake(contact: Contact, step: string, extra: OutgoingMessage['headers'] = []) {
    // Like core's should_attach_profile_data(): not before the contact has proven the invite.
    const avatar = step === 'vc-contact-confirm' ? this.avatarHeaders([contact]) : [];
    await this.send(
      {
        to: [{ name: contact.name, addr: contact.addr }],
        subject: 'Secure-Join',
        text: `Secure-Join: ${step}`,
        headers: [
          { name: 'Chat-Version', value: '1.0', kind: 'raw' },
          { name: 'Secure-Join', value: step, kind: 'raw' },
          ...extra,
          ...avatar,
        ],
        gossip: [{ addr: contact.addr, key: contact.publicKey }],
        encryption: { kind: 'asymmetric', keys: [contact.publicKey] },
        attach_pubkey: true,
        sign: true,
        compress: false,
      },
      contact.relays,
    );
    if (avatar.length) await this.markAvatarSent([contact]);
  }

  // ---------------------------------------------------------------- sending

  private async send(
    msg: Partial<OutgoingMessage> &
      Pick<
        OutgoingMessage,
        'to' | 'subject' | 'text' | 'headers' | 'encryption' | 'attach_pubkey' | 'sign' | 'compress'
      >,
    recipients: string[],
    bccSelf = false,
  ): Promise<string> {
    const { config } = this;
    const mid = msg.rfc724_mid ?? createMid();
    const timestamp = Math.floor(Date.now() / 1000);
    // 4xx is temporary, e.g. chatmail's rate limit; like core, try again later with the same message.
    for (let attempt = 0; ; attempt++) {
      let error: unknown;
      for (const relay of this.sendingRelays()) {
        const rendered = renderMessage({
          rfc724_mid: mid,
          from_addr: relay.addr,
          from_name: config.displayName,
          self_secret_key: config.secretKey,
          self_public_key: config.publicKey,
          gossip: [],
          timestamp,
          ...msg,
        });
        let smtp: SmtpClient | undefined;
        try {
          // Like core's connect(), a relay that cannot be reached or rejects the login is skipped.
          smtp = await this.smtp(relay.host);
          await smtp.login(relay.addr, relay.password);
        } catch (e) {
          error = e;
          await smtp?.quit().catch(() => undefined);
          continue;
        }
        try {
          await smtp.send(
            relay.addr,
            [...new Set(bccSelf && config.bccSelf ? [...recipients, relay.addr] : recipients)],
            rendered.raw,
          );
          await this.recordSmtp(relay.addr, true);
          error = undefined;
        } catch (e) {
          if (e instanceof SmtpError) await this.recordSmtp(relay.addr, false);
          error = e;
        } finally {
          await smtp.quit().catch(() => undefined);
        }
        break;
      }
      if (!error) break;
      const temporary = error instanceof SmtpError && error.code >= 400 && error.code < 500;
      if (!temporary || attempt >= SMTP_RETRY_DELAYS.length) throw error;
      await sleep(SMTP_RETRY_DELAYS[attempt]);
    }
    this.seen.add(mid);
    return mid;
  }

  /** Like core's sorted_transports(): the relay that worked last first, failed ones last, oldest failure first. */
  private sendingRelays(): { addr: string; password: string; host: string }[] {
    const c = this.config;
    const all = [
      { addr: c.addr, password: c.password, host: c.smtpHost },
      ...(c.relays ?? []).map(r => ({ addr: r.addr, password: r.password, host: r.host })),
    ];
    const failed = c.smtpFailed ?? [];
    const rank = (addr: string) => [addrEq(addr, c.smtpLast ?? '') ? 0 : 1, failed.findIndex(f => addrEq(f, addr)) + 1];
    return all
      .map((r, i) => ({ r, k: [...rank(r.addr), i] }))
      .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2])
      .map(x => x.r);
  }

  /** Like core's record_success() and record_failure(). */
  private async recordSmtp(addr: string, ok: boolean) {
    const c = this.config;
    const failed = (c.smtpFailed ?? []).filter(f => !addrEq(f, addr));
    if (ok) {
      if (addrEq(c.smtpLast ?? '', addr) && failed.length === (c.smtpFailed ?? []).length) return;
      c.smtpLast = addr;
    } else {
      failed.push(addr);
      if (addrEq(c.smtpLast ?? '', addr)) c.smtpLast = undefined;
    }
    c.smtpFailed = failed;
    await this.saveConfig();
  }

  private memberContacts(chat: Chat): Contact[] {
    return chat.members.map(fp => this.contacts.get(fp)).filter((c): c is Contact => !!c && !!c.publicKey);
  }

  private groupHeaders(chat: Chat, members: Contact[], avatar = false): OutgoingMessage['headers'] {
    return [
      { name: 'Chat-Group-ID', value: chat.grpid!, kind: 'raw' },
      { name: 'Chat-Group-Name', value: chat.name, kind: 'text' },
      { name: 'Chat-Group-Member-Fpr', value: members.map(m => m.fingerprint).join(' '), kind: 'raw' },
      ...(avatar ? [{ name: 'Chat-Group-Avatar', value: avatarHeader(chat.avatar), kind: 'raw' as const }] : []),
    ];
  }

  async sendText(chatId: string, text: string, attachment?: AttachmentData & MediaInfo, quoted?: Message) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error('unknown chat');
    if (chat.left) throw new Error(t('error.notMember'));
    const self = chat.type === 'self';
    const members = self ? [] : this.memberContacts(chat);
    if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));

    const msgs = this.messages.get(chatId) ?? [];
    const last = [...msgs].reverse().find(m => !m.info && m.state !== 'failed');
    const headers = [
      ...this.chatHeaders(chat, members, quoted?.id ?? last?.id),
      ...(attachment ? mediaHeaders(attachment) : []),
    ];
    // Like core's set_quote(): a message without text is quoted by its attachment's name.
    const quote = quoted ? quoted.text || quoted.attachments[0]?.filename || '' : undefined;

    const local: Message = {
      id: `pending-${createId()}`,
      chatId,
      from: 'self',
      text,
      timestamp: Date.now(),
      addedAt: Date.now(),
      state: 'pending',
      quote,
      replyTo: quoted?.id,
      attachments: attachment ? [await storeAttachment(this.store, attachment)] : [],
      reactions: {},
      ephemeralTimer: chat.ephemeralTimer,
    };
    await this.saveMessage(local);
    if (chat.isRequest) await this.acceptChat(chatId);
    try {
      const mid = await this.sendToChat(chat, members, {
        text,
        quote,
        headers,
        attachment,
        gossip: members.length > 1 ? members.map(m => ({ addr: m.addr, key: m.publicKey })) : [],
      });
      await this.msgStore.delete(chatId, local.id);
      this.messages.set(
        chatId,
        (this.messages.get(chatId) ?? []).filter(m => m.id !== local.id),
      );
      await this.saveMessage({
        ...local,
        id: mid,
        state: 'sent',
        ephemeralAt: local.ephemeralTimer && Date.now() + local.ephemeralTimer * 1000,
      });
    } catch (e) {
      await this.saveMessage({ ...local, state: 'failed', error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
    chat.lastActivity = Date.now();
    this.unarchive(chat);
    await this.saveChat(chat);
  }

  private chatHeaders(chat: Chat, members: Contact[], replyTo?: string): OutgoingMessage['headers'] {
    const headers: OutgoingMessage['headers'] = [{ name: 'Chat-Version', value: '1.0', kind: 'raw' }];
    if (replyTo) headers.push({ name: 'In-Reply-To', value: replyTo, kind: 'messageid' });
    if (chat.type !== 'self' && this.readReceipts)
      headers.push({ name: 'Chat-Disposition-Notification-To', value: this.config.addr, kind: 'raw' });
    if (chat.type === 'group') headers.push(...this.groupHeaders(chat, members, !!(chat.unpromoted && chat.avatar)));
    return headers;
  }

  /**
   * Sends own messages again, like core's resend_msgs(): with their Message-ID and date, so that
   * recipients that have them already drop the copy. A failed message gets its first Message-ID here.
   */
  async resend(chatId: string, msgIds: string[]) {
    const chat = this.chats.get(chatId);
    const msgs = msgIds.map(id => this.messages.get(chatId)?.find(m => m.id === id));
    if (!chat || msgs.some(m => !m) || !canResend(chat, msgs as Message[])) throw new Error('cannot resend');
    const self = chat.type === 'self';
    const members = self ? [] : this.memberContacts(chat);
    if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));
    for (const m of msgs as Message[]) {
      await this.saveMessage({ ...m, state: 'pending', error: undefined });
      try {
        const mid = await this.sendToChat(chat, members, {
          rfc724_mid: m.id.includes('@') ? m.id : createMid(),
          timestamp: Math.floor(m.timestamp / 1000),
          text: m.text,
          quote: m.quote,
          headers: [
            ...this.chatHeaders(chat, members, m.replyTo),
            ...(m.attachments[0] ? mediaHeaders(m.attachments[0]) : []),
          ],
          attachment: m.attachments[0] && (await attachmentData(this.store, m.attachments[0])),
          gossip: members.length > 1 ? members.map(c => ({ addr: c.addr, key: c.publicKey })) : [],
        });
        const state = m.state === 'read' ? 'read' : 'sent';
        if (mid !== m.id) {
          await this.msgStore.delete(chatId, m.id);
          this.messages.set(
            chatId,
            (this.messages.get(chatId) ?? []).filter(x => x.id !== m.id),
          );
        }
        await this.saveMessage({
          ...m,
          id: mid,
          state,
          error: undefined,
          ephemeralAt: m.ephemeralAt ?? (m.ephemeralTimer && Date.now() + m.ephemeralTimer * 1000),
        });
      } catch (e) {
        await this.saveMessage({ ...m, state: 'failed', error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    }
  }

  /** Sends to the chat's members and returns the Message-ID. */
  private async sendToChat(
    chat: Chat,
    members: Contact[],
    msg: Partial<OutgoingMessage> & Pick<OutgoingMessage, 'text' | 'headers'>,
  ): Promise<string> {
    // Like core, a chat without other members only goes to the server when another own device needs it.
    const self = chat.type === 'self' || !members.length;
    if (chat.ephemeralTimer)
      msg = {
        ...msg,
        headers: [...msg.headers, { name: 'Ephemeral-Timer', value: String(chat.ephemeralTimer), kind: 'raw' }],
      };
    if (self && !this.config.bccSelf) return msg.rfc724_mid ?? createMid();
    const avatar = self ? [] : this.avatarHeaders(members);
    const mid = await this.send(
      {
        to: self ? [{ name: '', addr: this.config.addr }] : members.map(m => ({ name: m.name, addr: m.addr })),
        subject: chat.type === 'group' ? chat.name : `Message from ${this.config.displayName || this.config.addr}`,
        encryption: { kind: 'asymmetric', keys: members.map(m => m.publicKey) },
        attach_pubkey: true,
        sign: true,
        compress: true,
        ...msg,
        headers: [...msg.headers, ...avatar],
      },
      members.flatMap(m => m.relays),
      true,
    );
    if (avatar.length) await this.markAvatarSent(members);
    if (chat.unpromoted) {
      delete chat.unpromoted;
      await this.saveChat(chat);
    }
    return mid;
  }

  /** Replaces the text of an own message, like core's send_edit_request(). */
  async sendEdit(chatId: string, msgId: string, text: string) {
    const chat = this.chats.get(chatId);
    const original = this.messages.get(chatId)?.find(m => m.id === msgId);
    if (!chat || !original || original.from !== 'self' || original.info || !original.text || !msgId.includes('@'))
      throw new Error('unknown message');
    if (!text.trim() || text === original.text) return;
    if (chat.left) throw new Error(t('error.notMember'));
    const self = chat.type === 'self';
    const members = self ? [] : this.memberContacts(chat);
    if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));
    const headers: OutgoingMessage['headers'] = [
      { name: 'Chat-Version', value: '1.0', kind: 'raw' },
      { name: 'In-Reply-To', value: msgId, kind: 'messageid' },
      { name: 'Chat-Edit', value: msgId, kind: 'messageid' },
    ];
    if (chat.type === 'group') headers.push(...this.groupHeaders(chat, members));
    await this.sendToChat(chat, members, { text: EDITED_PREFIX + text, quote: original.text, headers });
    await this.saveMessage({ ...original, text, edited: true });
  }

  /** Like Delta Chat's "Clear chat": every message deleted for me, which syncs to the own other devices. */
  async clearChat(chatId: string) {
    const ids = (this.messages.get(chatId) ?? []).map(m => m.id);
    if (ids.length) await this.deleteMessages(chatId, ids, false);
  }

  /**
   * Deletes a message like core's delete_msgs_ext(): for everyone only own sent messages, otherwise
   * here and, through a sync message, on the own other devices.
   */
  async deleteMessages(chatId: string, msgIds: string[], forAll: boolean) {
    const chat = this.chats.get(chatId);
    const msgs = msgIds.map(id => this.messages.get(chatId)?.find(x => x.id === id));
    if (!chat || !msgs.length || msgs.some(m => !m)) throw new Error('unknown message');
    const wire = msgIds.filter(id => id.includes('@'));
    if (forAll) {
      if (chat.left) throw new Error(t('error.notMember'));
      if (!canDeleteForAll(chat, msgs as Message[])) throw new Error('unknown message');
      const self = chat.type === 'self';
      const members = self ? [] : this.memberContacts(chat);
      if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));
      const headers: OutgoingMessage['headers'] = [
        { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        { name: 'Chat-Delete', value: msgIds.join(' '), kind: 'messageid' },
      ];
      if (chat.type === 'group') headers.push(...this.groupHeaders(chat, members));
      await this.sendToChat(chat, members, { text: '🚮', headers });
    } else if (this.config.bccSelf && wire.length) {
      await this.sendSync({ DeleteMessages: { msgs: wire } });
    }
    for (const id of msgIds) await this.deleteLocally(id);
  }

  /** The copy of `m` in "Saved messages", like core's get_saved_msg_id(). */
  savedCopy(m: Message): Message | undefined {
    return this.messages.get(SELF_CHAT)?.find(x => x.savedFrom === m.id);
  }

  /** The original of a copy in "Saved messages" while it exists, like core's get_original_msg_id(). */
  originalOf(m: Message): Message | undefined {
    return m.savedFrom ? this.messageById(m.savedFrom) : undefined;
  }

  /** Copies a message to "Saved messages" and tells the own other devices, like core's save_msgs(). */
  async saveToSelf(chatId: string, msgId: string) {
    const orig = this.messages.get(chatId)?.find(m => m.id === msgId);
    if (!orig || !savable(orig) || this.savedCopy(orig)) throw new Error('unknown message');
    const dest = createMid();
    await this.copyToSelf(orig, dest);
    if (this.config.bccSelf) await this.sendSync({ SaveMessage: { src: orig.id, dest } });
  }

  /** Like core's save_copy_in_self_talk(): sorted by the time of saving. */
  private async copyToSelf(orig: Message, id: string) {
    const chat = await this.selfChat();
    const now = Date.now();
    await this.saveMessage({
      ...orig,
      id,
      chatId: chat.id,
      savedFrom: orig.id,
      timestamp: now,
      addedAt: now,
      state: orig.from === 'self' ? 'sent' : 'received',
      reactions: {},
      unseenUid: undefined,
      wantsMdn: undefined,
      edited: undefined,
      pinned: undefined,
      readBy: undefined,
      error: undefined,
    });
    chat.lastActivity = now;
    await this.saveChat(chat);
    this.changed(`messages:${orig.chatId}`);
  }

  /** Sends sync items to the own other devices, like core's send_sync_msg(). */
  private async sendSync(...data: Record<string, unknown>[]) {
    const timestamp = Math.floor(Date.now() / 1000);
    await this.send(
      {
        to: [{ name: '', addr: this.config.addr }],
        subject: 'Multi-device synchronization',
        text: 'This message is used to synchronize data between your devices.',
        sync_json: JSON.stringify({ items: data.map(d => ({ timestamp, data: d })) }),
        headers: [{ name: 'Chat-Version', value: '1.0', kind: 'raw' }],
        encryption: { kind: 'asymmetric', keys: [] },
        attach_pubkey: false,
        sign: true,
        compress: true,
        from_name: '',
      },
      [],
      true,
    );
  }

  /** Pins or unpins a message for everyone in the chat, like core's set_pinned_state(). */
  async setPinned(chatId: string, msgId: string, pinned: boolean) {
    const chat = this.chats.get(chatId);
    const target = this.messages.get(chatId)?.find(m => m.id === msgId);
    if (!chat || !target || !pinnable(target)) throw new Error('unknown message');
    if (!!target.pinned === pinned) return;
    if (chat.left) throw new Error(t('error.notMember'));
    const self = chat.type === 'self';
    const members = self ? [] : this.memberContacts(chat);
    if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));
    const headers: OutgoingMessage['headers'] = [
      { name: 'Chat-Version', value: '1.0', kind: 'raw' },
      { name: 'In-Reply-To', value: msgId, kind: 'messageid' },
      { name: 'Chat-Content', value: pinned ? 'message-pinned' : 'message-unpinned', kind: 'raw' },
    ];
    if (chat.type === 'group') headers.push(...this.groupHeaders(chat, members));
    const text = t(pinned ? 'info.youPinned' : 'info.youUnpinned');
    const mid = await this.sendToChat(chat, members, { text, headers });
    await this.saveMessage({
      id: mid,
      chatId,
      from: 'self',
      text,
      timestamp: Date.now(),
      addedAt: Date.now(),
      state: 'sent',
      info: true,
      attachments: [],
      reactions: {},
      replyTo: msgId,
    });
    await this.saveMessage({ ...target, pinned: pinned || undefined });
  }

  /** Sets or, with an empty string, removes the own reaction, like core's send_reaction(). */
  async sendReaction(chatId: string, msgId: string, reaction: string) {
    const chat = this.chats.get(chatId);
    const target = this.messages.get(chatId)?.find(m => m.id === msgId);
    if (!chat || !target || target.info || !msgId.includes('@')) throw new Error('unknown message');
    const self = chat.type === 'self';
    const members = self ? [] : this.memberContacts(chat);
    if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));
    const headers: OutgoingMessage['headers'] = [
      { name: 'Chat-Version', value: '1.0', kind: 'raw' },
      { name: 'In-Reply-To', value: msgId, kind: 'messageid' },
    ];
    if (chat.type === 'group') headers.push(...this.groupHeaders(chat, members));
    await this.sendToChat(chat, members, { text: reaction, content_disposition: 'reaction', headers });
    const reactions = { ...target.reactions };
    if (reaction) reactions.self = reaction;
    else delete reactions.self;
    await this.saveMessage({ ...target, reactions });
  }

  async createGroup(name: string, memberFps: string[], avatar?: string): Promise<string> {
    const chat: Chat = {
      id: `g-${createId()}`,
      type: 'group',
      name: cleanName(name) || t('group.default'),
      grpid: createId(),
      members: memberFps.filter(fp => this.contacts.get(fp)?.publicKey),
      isRequest: false,
      left: false,
      lastActivity: Date.now(),
      createdAt: Date.now(),
      unread: 0,
      unpromoted: true,
      avatar,
      avatarAt: avatar ? Math.floor(Date.now() / 1000) * 1000 : undefined,
    };
    await this.saveChat(chat);
    await this.addInfo(chat.id, t('info.groupCreated'));
    return chat.id;
  }

  /** Adds a member like core's add_contact_to_chat(): one message per member, with the keys for the newcomer. */
  async addMember(chatId: string, fp: string) {
    const chat = this.chats.get(chatId);
    const c = this.contacts.get(fp);
    if (!chat || chat.type !== 'group' || !c?.publicKey) throw new Error('unknown contact');
    if (chat.left) throw new Error(t('error.notMember'));
    if (chat.members.includes(fp)) return;
    chat.members = [...chat.members, fp];
    await this.saveChat(chat);
    const members = this.memberContacts(chat);
    const mid = await this.sendToChat(chat, members, {
      text: `Member ${c.addr} added.`,
      headers: [
        { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        ...this.groupHeaders(chat, members, !!chat.avatar),
        { name: 'Chat-Group-Member-Added', value: c.addr, kind: 'raw' },
        { name: 'Chat-Group-Member-Added-Fpr', value: fp, kind: 'raw' },
      ],
      gossip: members.map(m => ({ addr: m.addr, key: m.publicKey })),
    });
    await this.addOwnInfo(chat, mid, t('info.youAdded', { addr: this.contactName(fp) }));
  }

  /** Like core's set_chat_profile_image(): a group nobody knows yet gets the image with its first message. */
  async setGroupAvatar(chatId: string, dataUrl: string | undefined) {
    const chat = this.chats.get(chatId);
    if (!chat || chat.type !== 'group') throw new Error('unknown chat');
    if (chat.left) throw new Error(t('error.notMember'));
    if (dataUrl === chat.avatar) return;
    chat.avatar = dataUrl;
    chat.avatarAt = Math.floor(Date.now() / 1000) * 1000;
    await this.saveChat(chat);
    if (chat.unpromoted) return;
    const members = this.memberContacts(chat);
    const mid = await this.sendToChat(chat, members, {
      text: 'Chat image changed.',
      headers: [
        { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        ...this.groupHeaders(chat, members, true),
        { name: 'Chat-Content', value: 'group-avatar-changed', kind: 'raw' },
      ],
    });
    await this.addOwnInfo(chat, mid, t(dataUrl ? 'info.youGroupImage' : 'info.youGroupImageDeleted'));
  }

  /** Like receive_imf's apply_group_changes(): only the newest message decides. */
  private applyGroupAvatar(chat: Chat, p: ParsedMessage) {
    const header = p.headers['chat-group-avatar'];
    const avatar = header === undefined ? undefined : parseAvatarHeader(header);
    const ts = this.timestamp(p);
    if (avatar === undefined || ts < (chat.avatarAt ?? 0)) return;
    chat.avatar = avatar ?? undefined;
    chat.avatarAt = ts;
  }

  /** Removes a member like core's remove_contact_from_chat(); the removed member is told too. */
  async removeMember(chatId: string, fp: string) {
    const chat = this.chats.get(chatId);
    const c = this.contacts.get(fp);
    if (!chat || chat.type !== 'group' || !c) throw new Error('unknown contact');
    if (chat.left) throw new Error(t('error.notMember'));
    if (!chat.members.includes(fp)) return;
    const before = this.memberContacts(chat);
    chat.members = chat.members.filter(x => x !== fp);
    await this.saveChat(chat);
    const mid = await this.sendToChat(chat, before, {
      text: `Member ${c.addr} was removed.`,
      headers: [
        { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        ...this.groupHeaders(chat, this.memberContacts(chat)),
        { name: 'Chat-Group-Member-Removed', value: c.addr, kind: 'raw' },
        { name: 'Chat-Group-Member-Removed-Fpr', value: fp, kind: 'raw' },
      ],
    });
    await this.addOwnInfo(chat, mid, t('info.youRemoved', { addr: this.contactName(fp) }));
  }

  /** Leaves a group like core's remove_contact_from_chat() with oneself; the chat and its messages stay. */
  async leaveGroup(chatId: string) {
    const chat = this.chats.get(chatId);
    if (!chat || chat.type !== 'group') throw new Error('unknown chat');
    if (chat.left) return;
    const members = this.memberContacts(chat);
    const mid = await this.sendToChat(chat, members, {
      text: `Member ${this.config.addr} was removed.`,
      headers: [
        { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        ...this.groupHeaders(chat, members),
        { name: 'Chat-Group-Member-Removed', value: this.config.addr, kind: 'raw' },
        { name: 'Chat-Group-Member-Removed-Fpr', value: this.config.fingerprint, kind: 'raw' },
      ],
    });
    chat.left = true;
    await this.addOwnInfo(chat, mid, t('info.youLeft'));
  }

  private async addOwnInfo(chat: Chat, id: string, text: string) {
    await this.saveMessage({
      id,
      chatId: chat.id,
      from: 'self',
      text,
      timestamp: Date.now(),
      state: 'sent',
      info: true,
      attachments: [],
      reactions: {},
    });
    chat.lastActivity = Date.now();
    await this.saveChat(chat);
  }

  // ---------------------------------------------------------------- webxdc

  /** The app Postmännche ships that `a` contains, recognised by the files in it. */
  webxdcApp(a: Attachment): Promise<WebxdcApp | undefined> {
    if (!isWebxdc(a.filename)) return Promise.resolve(undefined);
    if (a.webxdc) return Promise.resolve(webxdcApps.find(app => app.dir === a.webxdc!.app));
    let app = this.webxdcMatches.get(a.file);
    if (!app) {
      app = readFile(this.store, a).then(data => data && matchApp(data, webxdcApps, inflateStream));
      this.webxdcMatches.set(a.file, app);
    }
    return app;
  }

  private webxdcInstance(id: string): Message | undefined {
    const m = this.messageById(id);
    return m?.attachments.some(a => isWebxdc(a.filename)) ? m : undefined;
  }

  /** `window.webxdc.selfAddr` and `selfName` in an instance. */
  async webxdcSelf(id: string): Promise<{ addr: string; name: string }> {
    return {
      addr: await webxdcSelfAddr(this.config.fingerprint, id),
      name: this.config.displayName || this.config.addr,
    };
  }

  private webxdcRecord(id: string): Promise<WebxdcRecord> {
    let record = this.webxdcRecords.get(id);
    if (!record) {
      record = this.store.get<WebxdcRecord>(`webxdc/${id}`).then(r => r ?? { updates: [], unsent: [] });
      this.webxdcRecords.set(id, record);
    }
    return record;
  }

  /** Writes in order, so that the newest state of a record is written last. */
  private saveWebxdc(id: string, record: WebxdcRecord): Promise<void> {
    const write = this.webxdcWrites.then(() => this.store.put(`webxdc/${id}`, record));
    this.webxdcWrites = write.catch(() => undefined);
    return write;
  }

  private async saveWebxdcQueue() {
    await this.store.put('webxdcQueue', [...this.webxdcQueue]);
  }

  /** Updates after `serial` as apps get them, like core's get_webxdc_status_updates(). */
  async webxdcUpdates(id: string, serial: number): Promise<(StatusUpdate & { serial: number; max_serial: number })[]> {
    const { updates } = await this.webxdcRecord(id);
    return updates.slice(serial).map((u, i) => {
      const item = { ...u, serial: serial + i + 1, max_serial: updates.length };
      delete item.uid;
      return item;
    });
  }

  /** Like core's create_status_update_record(): stores new updates and applies their info, summary and document. */
  private async applyWebxdcUpdates(
    instance: Message,
    updates: StatusUpdate[],
    from: string,
    timestamp: number,
    info: boolean,
    unsent = false,
  ) {
    const record = await this.webxdcRecord(instance.id);
    const known = new Set(record.updates.map(u => u.uid));
    let state = instance.webxdc ?? {};
    let added = 0;
    for (const u of updates) {
      if (u.uid !== undefined && known.has(u.uid)) continue;
      known.add(u.uid);
      record.updates.push(u);
      added++;
      if (unsent && u.uid) record.unsent.push(u.uid);
      if (u.summary !== undefined && timestamp >= (state.summaryAt ?? 0))
        state = { ...state, summary: withoutBidi(u.summary), summaryAt: timestamp };
      if (u.document !== undefined && timestamp >= (state.documentAt ?? 0))
        state = { ...state, document: withoutBidi(u.document), documentAt: timestamp };
      if (info && u.info) await this.addWebxdcInfo(instance, from, u, timestamp);
    }
    if (!added) return;
    await this.saveWebxdc(instance.id, record);
    if (state !== instance.webxdc)
      await this.saveMessage({ ...(this.messageById(instance.id) ?? instance), webxdc: state });
    this.changed(`webxdc:${instance.id}`);
  }

  /** Like core: a sender's next info for the same instance replaces the last message of the chat if it is their info. */
  private async addWebxdcInfo(instance: Message, from: string, u: StatusUpdate, timestamp: number) {
    const id = `${u.uid ?? createId()}@webxdc.localhost`;
    if (this.messageById(id)) return;
    const text = withoutBidi(u.info!).slice(0, 1000);
    const last = this.messages.get(instance.chatId)?.at(-1);
    if (last?.webxdcInfo && last.from === from && last.replyTo === instance.id && u.href === undefined) {
      await this.saveMessage({ ...last, text, timestamp });
      return;
    }
    await this.saveMessage({
      id,
      chatId: instance.chatId,
      from,
      text,
      timestamp,
      state: from === 'self' ? 'sent' : 'received',
      info: true,
      webxdcInfo: true,
      replyTo: instance.id,
      attachments: [],
      reactions: {},
    });
  }

  /** Like core's send_webxdc_status_update(): stores the update, shows its info and sends it to the chat. */
  async sendWebxdcUpdate(id: string, value: unknown) {
    const instance = this.webxdcInstance(id);
    const chat = instance && this.chats.get(instance.chatId);
    if (!instance || !chat || !id.includes('@')) throw new Error('unknown webxdc instance');
    if (chat.left) throw new Error(t('error.notMember'));
    const update = statusUpdate(value);
    if (!update) throw new Error('invalid webxdc update');
    if (JSON.stringify(update).length > MAX_UPDATE_SIZE) throw new Error('webxdc update too large');
    update.uid = createId();
    await this.applyWebxdcUpdates(instance, [update], 'self', Date.now(), true, true);
    this.webxdcQueue.add(id);
    await this.saveWebxdcQueue();
    await this.flushWebxdc(id);
  }

  /** Sends the own updates not sent yet, several in one message like core's flush_status_updates(). */
  private flushWebxdc(id: string): Promise<void> {
    const run = (this.webxdcSending.get(id) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.sendUnsent(id));
    this.webxdcSending.set(id, run);
    return run;
  }

  private async sendUnsent(id: string) {
    const record = await this.webxdcRecord(id);
    const instance = this.webxdcInstance(id);
    const chat = instance && this.chats.get(instance.chatId);
    if (!record.unsent.length || !chat || chat.left) {
      this.webxdcQueue.delete(id);
      return this.saveWebxdcQueue();
    }
    const members = chat.type === 'self' ? [] : this.memberContacts(chat);
    if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));
    const unsent = new Set(record.unsent);
    const pending = record.updates.filter(u => u.uid !== undefined && unsent.has(u.uid));
    while (pending.length) {
      const batch = [pending.shift()!];
      while (pending.length && JSON.stringify([...batch, pending[0]]).length < MAX_UPDATE_SIZE)
        batch.push(pending.shift()!);
      const headers: OutgoingMessage['headers'] = [
        { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        { name: 'In-Reply-To', value: id, kind: 'messageid' },
        // Like core: no automatic replies to an update, should it go out unencrypted.
        { name: 'Auto-Submitted', value: 'auto-generated', kind: 'raw' },
      ];
      if (chat.type === 'group') headers.push(...this.groupHeaders(chat, members));
      await this.sendToChat(chat, members, {
        text: 'Webxdc Status Update',
        headers,
        status_update: JSON.stringify({ updates: batch }),
      });
      const sent = new Set(batch.map(u => u.uid));
      record.unsent = record.unsent.filter(uid => !sent.has(uid));
      await this.saveWebxdc(id, record);
    }
    this.webxdcQueue.delete(id);
    await this.saveWebxdcQueue();
  }

  /** Deletes the updates of a deleted instance and, like core, its info messages. */
  private async dropWebxdc(instance: Message) {
    this.webxdcRecords.delete(instance.id);
    await this.webxdcWrites;
    await this.store.delete(`webxdc/${instance.id}`);
    const list = this.messages.get(instance.chatId) ?? [];
    const infos = list.filter(m => m.webxdcInfo && m.replyTo === instance.id);
    if (!infos.length) return;
    this.messages.set(
      instance.chatId,
      list.filter(m => !infos.includes(m)),
    );
    for (const m of infos) await this.msgStore.delete(instance.chatId, m.id);
    this.changed(`messages:${instance.chatId}`);
  }

  // ---------------------------------------------------------------- receiving

  private parseContext() {
    const known: Record<string, string> = {};
    for (const c of this.contacts.values()) if (c.publicKey) known[c.fingerprint] = c.publicKey;
    const secrets = [
      ...[...this.bob.values()].map(b => ({
        id: `bob:${b.id}`,
        secret: `securejoin/${b.invite.fingerprint}/${b.invite.auth}`,
        expected_signer: b.invite.fingerprint,
      })),
      ...[...this.tokens.values()]
        .sort((a, b) => b.created - a.created)
        .map(t => ({
          id: `auth:${t.token}`,
          secret: `securejoin/${this.config.fingerprint}/${t.token}`,
          expected_signer: null,
        })),
    ];
    return {
      self_addrs: this.selfAddrs(),
      self_secret_key: this.config.secretKey,
      self_public_key: this.config.publicKey,
      symmetric_secrets: secrets,
      known_keys: known,
    };
  }

  /** Processes one raw message found at `at`, one at a time. Returns true if it should be deleted from the server. */
  receive(raw: Uint8Array, at?: ServerUid): Promise<boolean> {
    const result = this.receiving.then(async () => {
      this.current = at;
      try {
        return await this.receiveOne(raw);
      } finally {
        this.current = undefined;
      }
    });
    this.receiving = result.catch(() => undefined);
    return result;
  }

  private async receiveOne(raw: Uint8Array): Promise<boolean> {
    let p: ParsedMessage;
    try {
      p = parseMessage(raw, this.parseContext());
    } catch (e) {
      console.warn('dropping unparsable message', e);
      return false;
    }
    const mid = stripMid(p.headers['message-id']);
    if (mid && this.seen.has(mid)) {
      // The copy of an own disappearing message, which has to go from the server as well.
      const own = this.messageById(mid);
      if (own?.ephemeralTimer && !own.serverUid && this.current)
        await this.saveMessage({ ...own, serverUid: this.current });
    }
    if (!mid || this.seen.has(mid)) return false;
    await this.markSeen(mid);
    if (this.isSelfAddr(p.from.addr)) {
      await this.receiveOwn(p, mid);
      return false;
    }
    if (p.decryption_error) console.warn('decryption failed', mid, p.decryption_error);

    if (p.headers['secure-join-invitenumber'] || p.headers['secure-join']) {
      const res = await this.handleSecureJoin(p);
      if (res !== 'propagate') return res === 'done';
    }
    // Like core, the key is merged before the signature counts: keyupdates come unsigned.
    if (p.autocrypt && !p.signature) await this.mergeKey(p.autocrypt.fingerprint, p.autocrypt.key);
    if (!p.encrypted || !p.signature) return false;

    const sender = await this.senderContact(p);
    if (!sender) return false;
    // Like core, blocked contacts cannot start chats but still write in existing groups.
    const grpid = p.headers['chat-group-id'];
    if (sender.blocked && !(grpid && this.groupByGrpid(grpid))) return false;
    // Like core, a read receipt that names no message does not count as a sign of life.
    if (p.mdn_for.length || !/report-type="?disposition-notification/i.test(p.headers['content-type'] ?? '')) {
      await this.updateLastSeen(sender, this.timestamp(p));
    }
    const avatar = p.headers['chat-user-avatar'];
    if (avatar !== undefined) await this.applyAvatar(sender.fingerprint, avatar, this.timestamp(p));

    for (const g of p.gossip) {
      if (g.fingerprint === this.config.fingerprint || !g.can_encrypt) continue;
      if (this.contacts.get(g.fingerprint)?.publicKey) await this.mergeKey(g.fingerprint, g.key);
      else await this.upsertContact(g.fingerprint, g.addr, g.key).catch(() => undefined);
    }

    if (p.mdn_for.length) {
      for (const id of p.mdn_for) {
        const m = this.messageById(id);
        if (m && m.from === 'self' && !m.readBy?.[sender.fingerprint]) {
          const readBy = { ...m.readBy, [sender.fingerprint]: this.timestamp(p) };
          await this.saveMessage({ ...m, state: m.state === 'sent' ? 'read' : m.state, readBy });
        }
      }
      return false;
    }
    await this.handleChatMessage(p, mid, sender);
    return false;
  }

  /** Messages sent by another device of this profile, like core's receive_imf for outgoing messages. */
  private async receiveOwn(p: ParsedMessage, mid: string) {
    // A device that logged in with the same credentials made its own key and encrypts its copies to it.
    if (p.decryption_error || (p.signature && p.signature !== this.config.fingerprint)) {
      this.config.foreignKeyAt = Date.now();
      await this.saveConfig();
      this.changed('config');
      return;
    }
    if (!p.encrypted || p.signature !== this.config.fingerprint) return;
    if (!this.config.bccSelf) {
      this.config.bccSelf = true;
      await this.saveConfig();
    }
    await this.markSecured();
    if (p.mdn_for.length) return this.readElsewhere(p.mdn_for);
    if (p.is_sync) return this.applySync(p.sync_json);
    if (p.headers['secure-join'] || p.headers['secure-join-invitenumber']) return;
    for (const g of p.gossip) {
      if (g.fingerprint === this.config.fingerprint || !g.can_encrypt) continue;
      if (this.contacts.get(g.fingerprint)?.publicKey) await this.mergeKey(g.fingerprint, g.key);
      else await this.upsertContact(g.fingerprint, g.addr, g.key).catch(() => undefined);
    }
    const grpid = p.headers['chat-group-id'];
    let chat: Chat | undefined;
    if (grpid) {
      chat = this.groupByGrpid(grpid);
      const removed = p.headers['chat-group-member-removed'] ?? '';
      // A removal also goes to the removed member.
      const members = this.recipientFingerprints(p).filter(
        fp => fp !== this.config.fingerprint && this.contacts.has(fp) && !addrEq(this.contacts.get(fp)!.addr, removed),
      );
      if (!chat) {
        if (!p.headers['chat-group-name']) return;
        chat = {
          id: `g-${createId()}`,
          type: 'group',
          name: cleanName(p.headers['chat-group-name']) || t('group.default'),
          grpid,
          members,
          isRequest: false,
          left: false,
          lastActivity: Date.now(),
          createdAt: Date.now(),
          unread: 0,
        };
      } else if (members.length) {
        chat.members = members;
      }
      const name = cleanName(p.headers['chat-group-name'] ?? '');
      if (name) chat.name = name;
      if (p.headers['chat-group-member-removed'] && this.isSelfAddr(p.headers['chat-group-member-removed']))
        chat.left = true;
      this.applyGroupAvatar(chat, p);
      await this.saveChat(chat);
    } else {
      const toSelf = p.recipients.length > 0 && p.recipients.every(r => this.isSelfAddr(r.addr));
      const fp =
        p.intended_recipients.find(f => f !== this.config.fingerprint && this.contacts.get(f)?.publicKey) ??
        this.recipientFingerprints(p).find(f => f !== this.config.fingerprint);
      if (toSelf) chat = await this.selfChat();
      else if (fp) chat = await this.singleChat(fp, false);
      else return;
      if (chat.isRequest) await this.acceptChat(chat.id);
    }
    await this.applyMessage(p, mid, chat, 'self');
  }

  /** The sync items Postmännche can apply, see core src/sync.rs. */
  private async applySync(json: string | null) {
    let items: { data?: Record<string, unknown> }[] = [];
    try {
      items = JSON.parse(json ?? '{}').items ?? [];
    } catch {
      return;
    }
    for (const { data } of items) {
      const config = data?.Config as { key?: unknown; val?: unknown } | undefined;
      if (config?.key === 'Displayname' && typeof config.val === 'string') await this.setDisplayName(config.val, false);
      if (config?.key === 'Selfavatar' && typeof config.val === 'string') {
        const avatar = config.val ? avatarDataUrl(config.val) : undefined;
        if (avatar || !config.val) await this.setAvatar(avatar, false);
      }
      const alter = data?.AlterChat as
        { id?: Record<string, unknown>; action?: string | { SetVisibility?: string; Rename?: unknown } } | undefined;
      const contactFp = typeof alter?.id?.ContactFingerprint === 'string' ? alter.id.ContactFingerprint : undefined;
      if (contactFp && (alter?.action === 'Block' || alter?.action === 'Unblock'))
        await this.setBlocked(contactFp, alter.action === 'Block', false);
      const deleted = alter?.action === 'Delete' && this.chatBySyncId(alter.id);
      if (deleted) {
        await this.removeChat(deleted.id);
        if (deleted.type === 'self') await this.selfChat();
      }
      const action = typeof alter?.action === 'object' ? alter.action : undefined;
      const visibility = action?.SetVisibility;
      const target = visibility && this.chatBySyncId(alter?.id);
      if (target)
        await this.applyVisibility(
          target,
          visibility === 'Archived' ? 'archived' : visibility === 'Pinned' ? 'pinned' : undefined,
        );
      const rename = action?.Rename;
      const renamed =
        typeof rename === 'string' && typeof alter?.id?.ContactFingerprint === 'string'
          ? this.contactByFingerprint(alter.id.ContactFingerprint)
          : undefined;
      if (renamed && typeof rename === 'string') {
        await this.saveContact({ ...renamed, nickname: cleanName(rename) || undefined });
        this.changed('contacts');
      }
      const save = data?.SaveMessage as { src?: string; dest?: string } | undefined;
      const del = data?.DeleteMessages as { msgs?: string[] } | undefined;
      if (save?.src && save.dest && !this.messageById(save.dest)) {
        const orig = this.messageById(save.src);
        if (orig && savable(orig) && !this.savedCopy(orig)) await this.copyToSelf(orig, save.dest);
      }
      for (const id of del?.msgs ?? []) await this.deleteLocally(id);
      if (alter?.action === 'Accept') await this.applyAccept(alter.id);
      const addToken = data?.AddQrToken as QrTokenData | undefined;
      if (addToken) await this.addToken(addToken);
      const delToken = data?.DeleteQrToken as QrTokenData | undefined;
      if (delToken) await this.deleteTokens(delToken);
      const transports = data?.Transports as { transports?: unknown; removed_transports?: unknown } | undefined;
      if (transports) await this.applyRelays(transports.transports, transports.removed_transports);
    }
  }

  /** Like core's sync_alter_chat() with SyncAction::Accept. */
  private async applyAccept(id: Record<string, unknown> | undefined) {
    const chat = this.chatBySyncId(id);
    if (chat) return this.acceptChat(chat.id);
    const fp = typeof id?.ContactFingerprint === 'string' ? id.ContactFingerprint.toUpperCase() : undefined;
    if (fp && this.contacts.get(fp)?.publicKey) await this.singleChat(fp, false);
  }

  /** Like core's add_qr_token(): an invite another device created. */
  private async addToken(d: QrTokenData) {
    if (typeof d.auth !== 'string' || !d.auth || typeof d.invitenumber !== 'string' || this.tokens.has(d.auth)) return;
    const t: AuthToken = {
      token: d.auth,
      grpid: typeof d.grpid === 'string' ? d.grpid : '',
      created: Date.now(),
      invitenumber: d.invitenumber,
    };
    this.tokens.set(t.token, t);
    await this.store.put(`token/${t.token}`, t);
  }

  /** Like core's delete_qr_token(): withdrawing an invite withdraws every invite of that chat. */
  private async deleteTokens(d: QrTokenData) {
    const grpids = new Set(
      [...this.tokens.values()].filter(t => t.token === d.auth || t.invitenumber === d.invitenumber).map(t => t.grpid),
    );
    if (d.invitenumber === this.config.inviteNumber) grpids.add('');
    if (grpids.has('')) {
      this.config.inviteNumber = createId();
      await this.saveConfig();
    }
    for (const t of [...this.tokens.values()]) {
      if (!grpids.has(t.grpid)) continue;
      this.tokens.delete(t.token);
      await this.store.delete(`token/${t.token}`);
    }
  }

  /** Like core's add_or_update_transport(): on a chatmail relay the first login creates the account. */
  async addRelay(addr: string, password: string) {
    addr = addr.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(addr)) throw new Error(t('relays.invalid'));
    if (this.isSelfAddr(addr)) throw new Error(t('relays.known'));
    if (this.selfAddrs().length >= MAX_RELAYS) throw new Error(t('relays.limit', { n: MAX_RELAYS }));
    const host = addr.split('@')[1];
    await this.checkLogin(addr, password, host);
    await this.applyRelays([{ ...loginParams(addr, password, host), timestamp: Math.floor(Date.now() / 1000) }], []);
    if (this.config.bccSelf) await this.sendSync({ Transports: this.transportsSyncData() });
    this.sendKeyupdates().catch(e => console.warn('keyupdate failed', e));
  }

  /** Like Delta Chat's "Edit relay": stores a new password after checking it; the password on the relay stays. */
  async changeRelayPassword(addr: string, password: string) {
    const c = this.config;
    const box = this.mailbox(addr);
    if (!box) return;
    await this.checkLogin(box.addr, password, box.host);
    // Like core's add_timestamp after reconfiguring, so the other devices take the new password.
    const timestamp = Math.max(Math.floor(Date.now() / 1000), box.addedAt + 1);
    const relay = c.relays?.find(r => addrEq(r.addr, addr));
    if (relay) Object.assign(relay, { password, addedAt: timestamp, ...loginParams(relay.addr, password, relay.host) });
    else Object.assign(c, { password, addedAt: timestamp });
    c.smtpFailed = c.smtpFailed?.filter(f => !addrEq(f, addr));
    await this.saveConfig();
    this.loops.get(box.addr)?.abort();
    this.loops.delete(box.addr);
    this.startLoops();
    if (relay && c.bccSelf) await this.sendSync({ Transports: this.transportsSyncData() });
  }

  /** The iroh relay the primary relay announces for "Add second device", like core's metadata. */
  async irohRelay(): Promise<string | undefined> {
    const c = this.config;
    const imap = await this.imap(c.imapHost);
    try {
      await imap.login(c.addr, c.password);
      return await imap.serverMetadata('/shared/vendor/deltachat/irohrelay');
    } finally {
      imap.close();
    }
  }

  private async checkLogin(addr: string, password: string, host: string) {
    const imap = await this.imap(host).catch(e => {
      if (e instanceof RelayNotAllowed || e instanceof BridgeBlocked || e instanceof LocalBridgeDown) throw e;
      throw new Error(t('relays.unreachable', { host }));
    });
    try {
      await imap.login(addr, password).catch(() => {
        throw new Error(t('relays.loginFailed'));
      });
    } finally {
      imap.close();
    }
  }

  /** Like core's delete_transport(): never the last relay; the other devices learn it through a sync message. */
  async removeRelay(addr: string) {
    const c = this.config;
    if (this.selfAddrs().length <= 1) throw new Error('cannot remove the last relay');
    const addedAt = addrEq(addr, c.addr) ? (c.addedAt ?? 0) : c.relays?.find(r => addrEq(r.addr, addr))?.addedAt;
    if (addedAt === undefined) return;
    // Not earlier than the addition, or the other devices would ignore the removal.
    const timestamp = Math.max(Math.floor(Date.now() / 1000), addedAt);
    await this.applyRelays([], [{ addr: addr.toLowerCase(), timestamp }]);
    if (c.bccSelf) await this.sendSync({ Transports: this.transportsSyncData() });
    this.sendKeyupdates().catch(e => console.warn('keyupdate failed', e));
  }

  /**
   * Like core's maybe_send_keyupdate_message(): contacts learn the relay list from the own key, so after a change
   * those who may write without hearing from us get it, unsigned, so no recipient learns who else is in the chunk.
   */
  private async sendKeyupdates() {
    const since = Date.now() - KEYUPDATE_MAX_SILENCE;
    const freshness = new Map<string, number>();
    const seen = (fp: string, at: number) => freshness.set(fp, Math.max(freshness.get(fp) ?? 0, at));
    for (const chat of this.chats.values()) {
      if (chat.isRequest || chat.left) continue;
      if (chat.type === 'group') {
        for (const fp of chat.members) seen(fp, chat.lastActivity);
      } else if (chat.type === 'single' && chat.contact) {
        const c = this.contacts.get(chat.contact);
        const sent = (this.messages.get(chat.id) ?? []).filter(m => m.from === 'self' && !m.info).map(m => m.timestamp);
        seen(chat.contact, Math.max(c?.lastSeen ?? 0, chat.createdAt ?? 0, ...sent));
      }
    }
    const recipients = [...freshness]
      .filter(([fp, at]) => at > since && fp !== this.config.fingerprint)
      .map(([fp, at]) => ({ contact: this.contacts.get(fp), at }))
      .filter((r): r is { contact: Contact; at: number } => !!r.contact?.publicKey && !r.contact.blocked)
      .sort((a, b) => b.at - a.at)
      .slice(0, KEYUPDATE_MAX_RECIPIENTS)
      .map(r => r.contact);
    // Freshness decides who is told, but not who shares a chunk.
    for (let i = recipients.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [recipients[i], recipients[j]] = [recipients[j], recipients[i]];
    }
    for (let i = 0; i < recipients.length; i += KEYUPDATE_CHUNK) {
      const chunk = recipients.slice(i, i + KEYUPDATE_CHUNK);
      await this.send(
        {
          to: [],
          subject: 'Keyupdate',
          text: '',
          headers: [],
          keyupdate: true,
          from_name: '',
          encryption: { kind: 'asymmetric', keys: chunk.map(c => c.publicKey) },
          attach_pubkey: true,
          sign: false,
          compress: false,
        },
        chunk.flatMap(c => c.relays),
      );
    }
  }

  /** Like core's send_sync_transports(); the relay the profile was created with is never sent, so its password stays here. */
  private transportsSyncData() {
    const c = this.config;
    return {
      transports: (c.relays ?? [])
        .filter(r => r.entered && r.configured)
        .map(r => ({ entered: r.entered, configured: r.configured, timestamp: r.addedAt, is_published: true })),
      removed_transports: (c.removedRelays ?? []).map(r => ({ addr: r.addr, timestamp: r.at })),
    };
  }

  /** Like core's sync_transports(): relays another device added or removed. */
  private async applyRelays(added: unknown, removed: unknown) {
    const c = this.config;
    const before = this.selfAddrs().join();
    const relays = [...(c.relays ?? [])];
    const tombstones = [...(c.removedRelays ?? [])];
    const removals: { addr: string; at: number }[] = [];
    for (const r of Array.isArray(removed) ? (removed as { addr?: unknown; timestamp?: unknown }[]) : []) {
      if (typeof r?.addr === 'string' && typeof r.timestamp === 'number')
        removals.push({ addr: r.addr.toLowerCase(), at: r.timestamp });
    }
    for (const d of Array.isArray(added)
      ? (added as { entered?: unknown; configured?: unknown; timestamp?: unknown; is_published?: unknown }[])
      : []) {
      const relay = typeof d?.timestamp === 'number' ? relayFromCore(d.entered, d.configured, d.timestamp) : undefined;
      if (!relay) continue;
      if (d.is_published === false) {
        removals.push({ addr: relay.addr, at: relay.addedAt });
        continue;
      }
      // Removal wins a tie, like in core.
      if (tombstones.some(r => r.addr === relay.addr && r.at >= relay.addedAt)) continue;
      if (addrEq(relay.addr, c.addr)) {
        if (relay.addedAt > (c.addedAt ?? 0)) Object.assign(c, { password: relay.password, addedAt: relay.addedAt });
        continue;
      }
      const known = relays.find(r => r.addr === relay.addr);
      if (!known) relays.push(relay);
      else if (relay.addedAt > known.addedAt)
        Object.assign(known, {
          password: relay.password,
          host: relay.host,
          addedAt: relay.addedAt,
          entered: relay.entered,
          configured: relay.configured,
        });
    }
    let promoted = false;
    for (const { addr, at } of removals) {
      const tombstone = tombstones.find(r => r.addr === addr);
      if (!tombstone) tombstones.push({ addr, at });
      else tombstone.at = Math.max(tombstone.at, at);
      // Removing the last relay would leave the profile without one, as in core.
      if (!relays.length) continue;
      if (addrEq(addr, c.addr) && (c.addedAt ?? 0) <= at) {
        const next = relays.shift()!;
        Object.assign(c, {
          addr: next.addr,
          password: next.password,
          imapHost: next.host,
          smtpHost: next.host,
          addedAt: next.addedAt,
          uidValidity: next.uidValidity,
          lastUid: next.lastUid,
        });
        promoted = true;
      } else {
        const i = relays.findIndex(r => r.addr === addr && r.addedAt <= at);
        if (i >= 0) relays.splice(i, 1);
      }
    }
    c.relays = relays;
    c.removedRelays = tombstones;
    if (this.selfAddrs().join() !== before) {
      // Like core, the own key lists every relay for contacts to write to.
      c.publicKey = importKeypair(c.secretKey, c.addr, this.selfAddrs()).public;
      for (const key of ['seenQueue', 'deleteQueue'] as const) {
        for (const addr of this[key].keys()) if (!this.isSelfAddr(addr)) this[key].delete(addr);
        await this.saveQueue(key);
      }
      if (promoted) {
        for (const loop of this.loops.values()) loop.abort();
        this.loops.clear();
      }
      this.startLoops();
    }
    await this.saveConfig();
    this.changed('config');
  }

  private async deleteLocally(id: string) {
    const m = this.messageById(id);
    if (!m) return;
    this.messages.set(
      m.chatId,
      (this.messages.get(m.chatId) ?? []).filter(x => x.id !== id),
    );
    await this.msgStore.delete(m.chatId, id);
    await this.deleteFiles([m]);
    this.changed(`messages:${m.chatId}`);
    const orig = this.originalOf(m);
    if (orig) this.changed(`messages:${orig.chatId}`);
    if (this.savedCopy(m)) this.changed(`messages:${SELF_CHAT}`);
  }

  private async senderContact(p: ParsedMessage): Promise<Contact | undefined> {
    const fp = p.signature!;
    if (p.autocrypt && p.autocrypt.fingerprint === fp) {
      return this.upsertContact(fp, p.from.addr, p.autocrypt.key, p.from.name);
    }
    const c = this.contacts.get(fp);
    if (c && p.from.name && cleanName(p.from.name) !== c.name) {
      await this.saveContact({ ...c, name: cleanName(p.from.name) });
    }
    return this.contacts.get(fp);
  }

  private timestamp(p: ParsedMessage): number {
    const t = Date.parse(p.headers['date'] ?? '');
    return Number.isFinite(t) ? Math.min(t, Date.now()) : Date.now();
  }

  private async handleChatMessage(p: ParsedMessage, mid: string, sender: Contact) {
    const grpid = p.headers['chat-group-id'];
    let chat: Chat;
    if (grpid) {
      const found = await this.groupChat(p, grpid, sender);
      if (!found) return;
      chat = found;
    } else {
      chat = await this.singleChat(sender.fingerprint, !this.isAccepted(sender));
    }
    await this.applyMessage(p, mid, chat, sender.fingerprint);
  }

  private async applyMessage(p: ParsedMessage, mid: string, chat: Chat, from: string) {
    await this.applyTimer(p, chat, from);
    const edit = stripMid(p.headers['chat-edit']);
    const del = p.headers['chat-delete'];
    if (edit) {
      const orig = this.messageById(edit);
      if (orig && orig.from === from)
        await this.saveMessage({
          ...orig,
          text: p.text.startsWith(EDITED_PREFIX) ? p.text.slice(EDITED_PREFIX.length) : p.text,
          edited: true,
        });
      return;
    }
    if (del) {
      for (const id of del.split(/\s+/).map(stripMid)) {
        const orig = this.messageById(id);
        if (orig && orig.from === from) {
          this.messages.set(
            orig.chatId,
            (this.messages.get(orig.chatId) ?? []).filter(m => m.id !== id),
          );
          await this.msgStore.delete(orig.chatId, id);
          await this.deleteFiles([orig]);
          this.changed(`messages:${orig.chatId}`);
        }
      }
      return;
    }
    if (p.is_reaction) {
      const target = this.messageById(stripMid(p.headers['in-reply-to']));
      if (target) {
        const reactions = { ...target.reactions };
        const r = p.text.trim().slice(0, 32);
        if (r) reactions[from] = r;
        else delete reactions[from];
        await this.saveMessage({ ...target, reactions });
        // Like core's IncomingReaction: only reactions to own messages notify.
        if (r && target.from === 'self' && from !== 'self') {
          this.dispatchEvent(
            new CustomEvent('incoming', { detail: { chatId: target.chatId, from, msgId: target.id, reaction: r } }),
          );
        }
      }
      return;
    }
    const xdc = p.attachments.some(a => isWebxdc(a.filename));
    if (p.status_update !== null && !xdc) {
      const instance = this.webxdcInstance(stripMid(p.headers['in-reply-to']));
      const member = from === 'self' || !!this.chats.get(instance?.chatId ?? '')?.members.includes(from);
      if (instance && member)
        await this.applyWebxdcUpdates(instance, parseStatusUpdates(p.status_update), from, this.timestamp(p), true);
      if (!p.text && !p.attachments.length) return;
    }
    const own = from === 'self';
    const content = p.headers['chat-content'];
    if (content === 'call-accepted' || content === 'call-ended') return this.applyCallChange(p, chat, from);
    const info = this.systemInfo(p, from);
    if (info !== undefined) {
      if (info === null) return;
      const pin =
        content === 'message-pinned' || content === 'message-unpinned'
          ? this.messageById(stripMid(p.headers['in-reply-to']))
          : undefined;
      if (pin && pin.chatId === chat.id) await this.applyPin(p, pin, chat, from);
      await this.saveMessage({
        id: mid,
        chatId: chat.id,
        from,
        text: info,
        timestamp: this.timestamp(p),
        state: 'received',
        info: true,
        attachments: [],
        reactions: {},
        replyTo: pin?.id,
      });
      if (p.headers['chat-content'] !== 'message-unpinned') {
        chat.lastActivity = Date.now();
        this.unarchive(chat);
        await this.saveChat(chat);
      }
      return;
    }
    if (!p.text && !p.attachments.length) return;
    // Like core's parse_videochat_headers(); place_outgoing_call() refuses groups.
    const room = content === 'call' ? p.headers['chat-webrtc-room'] : undefined;
    const call =
      room === undefined
        ? undefined
        : { video: Number(p.headers['chat-webrtc-has-video-initially']) > 0, offer: own ? undefined : room };
    if (call && chat.type !== 'single') return;

    await this.saveMessage({
      id: mid,
      chatId: chat.id,
      from,
      text: call ? '' : p.text,
      timestamp: this.timestamp(p),
      quote: call ? undefined : (p.quote ?? undefined),
      replyTo: !call && p.quote !== null ? stripMid(p.headers['in-reply-to']) || undefined : undefined,
      call,
      state: own ? 'sent' : 'received',
      attachments: await Promise.all(mediaInfo(p.attachments, p.headers).map(a => storeAttachment(this.store, a))),
      reactions: {},
      unseenUid: own ? undefined : this.current,
      wantsMdn: (!own && p.encrypted && !!p.headers['chat-disposition-notification-to']) || undefined,
      ...this.ephemeralFields(p, own),
    });
    // Like core, the updates an instance brings along add no info messages.
    const instance = xdc && p.status_update !== null ? this.webxdcInstance(mid) : undefined;
    if (instance)
      await this.applyWebxdcUpdates(instance, parseStatusUpdates(p.status_update!), from, this.timestamp(p), false);
    chat.lastActivity = Date.now();
    if (!own) chat.unread += 1;
    this.unarchive(chat);
    await this.saveChat(chat);
    if (own) return;
    const ringing = call && !isStale({ timestamp: this.timestamp(p) } as CallMessage);
    if (ringing) this.dispatchEvent(new CustomEvent('call', { detail: { kind: 'incoming', msgId: mid } }));
    else this.dispatchEvent(new CustomEvent('incoming', { detail: { chatId: chat.id, from, msgId: mid } }));
  }

  /** Like core's handle_call_msg() for "call-accepted" and "call-ended", which refer to the call by In-Reply-To. */
  private async applyCallChange(p: ParsedMessage, chat: Chat, from: string) {
    const m = this.callById(stripMid(p.headers['in-reply-to']));
    if (!m || m.chatId !== chat.id) return;
    const c = { ...m.call };
    const incoming = m.from !== 'self';
    const now = Date.now();
    if (p.headers['chat-content'] === 'call-accepted') {
      if (c.acceptedAt || c.endedAt) return;
      c.acceptedAt = now;
      delete c.offer;
      await this.saveMessage({ ...m, call: c });
      const answer = incoming ? undefined : p.headers['chat-webrtc-accepted'];
      this.dispatchEvent(new CustomEvent('call', { detail: { kind: 'accepted', msgId: m.id, answer } }));
      return;
    }
    if (c.endedAt) return;
    c.endedAt = now;
    // Before it was accepted, an end from the caller's side cancels the call, from the callee's side declines it.
    if (!c.acceptedAt && incoming !== (from === 'self')) c.canceled = true;
    delete c.offer;
    await this.saveMessage({ ...m, call: c });
    this.dispatchEvent(new CustomEvent('call', { detail: { kind: 'ended', msgId: m.id } }));
  }

  callById(id: string): CallMessage | undefined {
    const m = this.messageById(id);
    return m && isCall(m) ? m : undefined;
  }

  /** Like core's ice_servers(): the TURN servers of the relays, or core's fallback. */
  iceServers(): IceServer[] {
    const now = Date.now();
    const servers = [...this.turn.values()].filter(e => e.expires > now).flatMap(e => e.servers);
    return servers.length ? servers : FALLBACK_ICE_SERVERS;
  }

  /** Like core's update_metadata(): new TURN credentials when the known ones expire within 12 hours. */
  private async loadTurn(imap: ImapClient, addr: string) {
    if ((this.turn.get(addr)?.expires ?? 0) > Date.now() + 12 * 3_600_000) return;
    const value = await imap.serverMetadata('/shared/vendor/deltachat/turn').catch(() => undefined);
    const parsed = value ? iceServersFromMetadata(value) : undefined;
    if (parsed) this.turn.set(addr, parsed);
  }

  /** Like core's place_outgoing_call(): the SDP offer goes in a message, returns the call's id. */
  async placeCall(chatId: string, offer: string, video: boolean): Promise<string> {
    const chat = this.chats.get(chatId);
    if (!chat || chat.type !== 'single') throw new Error('unknown chat');
    const members = this.memberContacts(chat);
    if (!members.length) throw new Error(t('error.noKey'));
    const last = [...(this.messages.get(chatId) ?? [])].reverse().find(m => !m.info && m.state !== 'failed');
    const headers: OutgoingMessage['headers'] = [
      ...this.chatHeaders(chat, members, last?.id),
      { name: 'Chat-Content', value: 'call', kind: 'raw' },
      { name: 'Chat-Webrtc-Room', value: bEncode(offer), kind: 'raw' },
      { name: 'Chat-Webrtc-Has-Video-Initially', value: bEncode(video ? '1' : '0'), kind: 'raw' },
    ];
    if (chat.isRequest) await this.acceptChat(chatId);
    const timestamp = Date.now();
    const mid = await this.sendToChat(chat, members, { text: CALL_PLACEHOLDER, headers });
    await this.saveMessage({
      id: mid,
      chatId,
      from: 'self',
      text: '',
      timestamp,
      addedAt: Date.now(),
      state: 'sent',
      attachments: [],
      reactions: {},
      call: { video },
    });
    chat.lastActivity = Date.now();
    this.unarchive(chat);
    await this.saveChat(chat);
    return mid;
  }

  /** Like core's accept_incoming_call(): the SDP answer goes to the caller and the own devices. */
  async acceptCall(msgId: string, answer: string) {
    const m = this.callById(msgId);
    if (!m || m.from === 'self' || m.call.acceptedAt || m.call.endedAt) return;
    const chat = this.chats.get(m.chatId)!;
    if (chat.isRequest) await this.acceptChat(chat.id);
    await this.saveMessage({ ...m, call: { ...m.call, acceptedAt: Date.now(), offer: undefined } });
    await this.markRead(chat.id, msgId);
    await this.sendCallChange(chat, msgId, '[Call accepted]', [
      { name: 'Chat-Content', value: 'call-accepted', kind: 'raw' },
      { name: 'Chat-Webrtc-Accepted', value: bEncode(answer), kind: 'raw' },
    ]);
  }

  /** Like core's end_call(): cancels, declines or hangs up. */
  async endCall(msgId: string) {
    const m = this.callById(msgId);
    if (!m || m.call.endedAt) return;
    const c = { ...m.call, endedAt: Date.now(), offer: undefined };
    if (!c.acceptedAt && m.from === 'self') c.canceled = true;
    await this.saveMessage({ ...m, call: c });
    const chat = this.chats.get(m.chatId)!;
    if (m.from !== 'self' && !c.acceptedAt) await this.markRead(chat.id, msgId);
    await this.sendCallChange(chat, msgId, '[Call ended]', [
      { name: 'Chat-Content', value: 'call-ended', kind: 'raw' },
    ]);
  }

  private async sendCallChange(chat: Chat, callId: string, text: string, headers: OutgoingMessage['headers']) {
    const members = this.memberContacts(chat);
    await this.sendToChat(chat, members, {
      text,
      headers: [
        { name: 'Chat-Version', value: '1.0', kind: 'raw' },
        { name: 'In-Reply-To', value: callId, kind: 'messageid' },
        ...headers,
      ],
    });
  }

  /** Like core's parse_system_message_headers(); undefined: not a system message, null: nothing to show. */
  private systemInfo(p: ParsedMessage, from: string): string | null | undefined {
    const own = from === 'self';
    const name = this.contactName(from);
    const say = (other: Key, mine: Key, vars: Record<string, string> = {}) => t(own ? mine : other, { name, ...vars });
    const content = p.headers['chat-content'];
    if (content) {
      switch (content) {
        case 'message-pinned':
          return say('info.pinned', 'info.youPinned');
        case 'message-unpinned':
          return say('info.unpinned', 'info.youUnpinned');
        case 'group-avatar-changed':
          return p.headers['chat-group-avatar']?.trim() === '0'
            ? say('info.groupImageDeleted', 'info.youGroupImageDeleted')
            : say('info.groupImage', 'info.youGroupImage');
        case 'ephemeral-timer-changed':
          return this.timerInfo(ephemeralTimer(p), from);
        case 'location-streaming-enabled':
          return say('info.location', 'info.youLocation');
        case 'protection-enabled':
        case 'protection-disabled':
        case 'call-accepted':
        case 'call-ended':
          return null;
        default:
          return undefined;
      }
    }
    const removed = p.headers['chat-group-member-removed'];
    const added = p.headers['chat-group-member-added'];
    // groupChat() reports changes made by others.
    if (removed)
      return own ? t(this.isSelfAddr(removed) ? 'info.youLeft' : 'info.youRemoved', { addr: removed }) : null;
    if (added) return own ? t('info.youAdded', { addr: added }) : null;
    const oldName = p.headers['chat-group-name-changed'];
    if (oldName !== undefined)
      return say('info.groupName', 'info.youGroupName', {
        old: cleanName(oldName),
        new: cleanName(p.headers['chat-group-name'] ?? ''),
      });
    if (p.headers['chat-group-description-changed'] !== undefined)
      return say('info.groupDescription', 'info.youGroupDescription');
    return undefined;
  }

  /** Resolves recipients to member fingerprints like core's receive_imf does. */
  private recipientFingerprints(p: ParsedMessage): string[] {
    const fprs = (p.headers['chat-group-member-fpr'] ?? '').split(/\s+/).filter(Boolean);
    if (fprs.length >= p.recipients.length && fprs.length > 0) return fprs.slice(0, p.recipients.length);
    return p.recipients
      .map(r => [...this.contacts.values()].find(c => addrEq(c.addr, r.addr) && c.publicKey)?.fingerprint)
      .filter((fp): fp is string => !!fp);
  }

  private async groupChat(p: ParsedMessage, grpid: string, sender: Contact): Promise<Chat | undefined> {
    const self = this.config.fingerprint;
    const removed = p.headers['chat-group-member-removed'];
    const added = p.headers['chat-group-member-added'];
    let chat = this.groupByGrpid(grpid);
    if (!chat) {
      if (removed && this.isSelfAddr(removed)) return undefined;
      chat = {
        id: `g-${createId()}`,
        type: 'group',
        name: cleanName(p.headers['chat-group-name'] ?? '') || t('group.default'),
        grpid,
        members: [],
        isRequest: !this.isAccepted(sender),
        left: false,
        lastActivity: Date.now(),
        createdAt: Date.now(),
        unread: 0,
      };
    }
    const isNew = !this.chats.has(chat.id);
    const senderIsMember = chat.members.includes(sender.fingerprint);
    if (isNew || senderIsMember || (added && this.isSelfAddr(added))) {
      const members = new Set(this.recipientFingerprints(p).filter(fp => fp !== self && this.contacts.has(fp)));
      members.add(sender.fingerprint);
      if (removed) {
        if (this.isSelfAddr(removed)) {
          chat.left = true;
          await this.addInfo(chat.id, t('info.removedYou', { name: this.contactName(sender.fingerprint) }));
        } else {
          for (const fp of members) if (addrEq(this.contacts.get(fp)?.addr ?? '', removed)) members.delete(fp);
          const name = this.contactName(sender.fingerprint);
          await this.addInfo(
            chat.id,
            addrEq(removed, sender.addr) ? t('info.left', { name }) : t('info.removed', { addr: removed, name }),
          );
        }
      }
      if (added) {
        if (this.isSelfAddr(added)) {
          chat.left = false;
          if (!p.headers['secure-join'])
            await this.addInfo(chat.id, t('info.addedYou', { name: this.contactName(sender.fingerprint) }));
        } else
          await this.addInfo(chat.id, t('info.added', { addr: added, name: this.contactName(sender.fingerprint) }));
      }
      chat.members = [...members];
      const name = cleanName(p.headers['chat-group-name'] ?? '');
      if (name && name !== chat.name) chat.name = name;
      this.applyGroupAvatar(chat, p);
    }
    await this.saveChat(chat);
    return chat;
  }

  // ---------------------------------------------------------------- securejoin (see core src/securejoin.rs)

  /** Core attaches the own avatar to vc-request-with-auth and vc-contact-confirm. */
  private async handshakeAvatar(p: ParsedMessage) {
    const avatar = p.headers['chat-user-avatar'];
    if (avatar !== undefined && p.signature) await this.applyAvatar(p.signature, avatar, this.timestamp(p));
  }

  private async handleSecureJoin(p: ParsedMessage): Promise<HandshakeResult> {
    const self = this.config.fingerprint;
    const step = p.headers['secure-join-invitenumber'] ? 'vc-request' : p.headers['secure-join'];

    if (!['vc-request', 'vc-request-pubkey', 'vc-pubkey'].includes(step)) {
      // Protect against surreptitious forwarding: the message must gossip our own key.
      if (!p.gossip.some(g => g.fingerprint === self)) return 'ignore';
    }

    switch (step) {
      case 'vc-request': {
        const number = p.headers['secure-join-invitenumber'];
        const known =
          number === this.config.inviteNumber || [...this.tokens.values()].some(t => t.invitenumber === number);
        if (!known || !p.autocrypt) return 'ignore';
        const c = await this.upsertContact(p.autocrypt.fingerprint, p.from.addr, p.autocrypt.key);
        if (c.blocked) return 'ignore';
        await this.sendHandshake(c, 'vc-auth-required');
        return 'done';
      }
      case 'vc-request-pubkey': {
        const auth = p.headers['secure-join-auth'];
        if (!auth || p.symmetric_secret_id !== `auth:${auth}` || !this.tokens.has(auth)) return 'ignore';
        if ([...this.contacts.values()].some(c => c.blocked && addrEq(c.addr, p.from.addr))) return 'ignore';
        await this.send(
          {
            to: [],
            subject: 'Secure-Join',
            text: 'Secure-Join',
            headers: [
              { name: 'Secure-Join', value: 'vc-pubkey', kind: 'raw' },
              { name: 'Secure-Join-Auth', value: auth, kind: 'text' },
            ],
            encryption: { kind: 'symmetric', secret: `securejoin/${self}/${auth}` },
            attach_pubkey: true,
            sign: true,
            compress: false,
            from_name: '',
          },
          [p.from.addr],
        );
        return 'done';
      }
      case 'vc-pubkey':
      case 'vc-auth-required':
      case 'vg-auth-required': {
        let handled = false;
        for (const b of this.bob.values()) {
          if (b.stage !== 'pubkey' || !p.encrypted || p.signature !== b.invite.fingerprint) continue;
          if (p.symmetric_secret_id && p.symmetric_secret_id !== `bob:${b.id}`) continue;
          const key =
            p.autocrypt?.fingerprint === b.invite.fingerprint
              ? p.autocrypt.key
              : this.contacts.get(b.invite.fingerprint)?.publicKey;
          if (!key) continue;
          const alice = await this.upsertContact(b.invite.fingerprint, b.invite.addrs[0], key, b.invite.name);
          await this.sendRequestWithAuth(b.invite, alice);
          b.stage = 'confirm';
          await this.store.put(`bob/${b.id}`, b);
          handled = true;
        }
        return handled ? 'done' : 'ignore';
      }
      case 'vc-request-with-auth':
      case 'vg-request-with-auth': {
        if (!p.encrypted || !p.signature) return 'ignore';
        const fp = (p.headers['secure-join-fingerprint'] ?? '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
        if (fp !== p.signature) return 'ignore';
        const token = this.tokens.get(p.headers['secure-join-auth'] ?? '');
        if (!token) return 'ignore';
        const bobContact = await this.senderContact(p);
        if (!bobContact || bobContact.fingerprint !== fp || bobContact.blocked) return 'ignore';
        await this.saveContact({ ...bobContact, verified: true });
        await this.handshakeAvatar(p);
        const bob = this.contacts.get(fp)!;
        if (token.grpid) {
          const chat = this.groupByGrpid(token.grpid);
          if (!chat || chat.left) return 'ignore';
          if (!chat.members.includes(fp)) chat.members.push(fp);
          await this.saveChat(chat);
          const members = this.memberContacts(chat);
          const mid = await this.send(
            {
              to: members.map(m => ({ name: m.name, addr: m.addr })),
              subject: chat.name,
              text: `Member ${bob.addr} added.`,
              headers: [
                { name: 'Chat-Version', value: '1.0', kind: 'raw' },
                ...this.groupHeaders(chat, members, !!chat.avatar),
                { name: 'Chat-Group-Member-Added', value: bob.addr, kind: 'raw' },
                { name: 'Secure-Join', value: 'vg-member-added', kind: 'raw' },
              ],
              gossip: members.map(m => ({ addr: m.addr, key: m.publicKey })),
              encryption: { kind: 'asymmetric', keys: members.map(m => m.publicKey) },
              attach_pubkey: true,
              sign: true,
              compress: false,
            },
            members.flatMap(m => m.relays),
            true,
          );
          await this.saveMessage({
            id: mid,
            chatId: chat.id,
            from: 'self',
            text: t('info.joinedGroup', { name: this.contactName(fp) }),
            timestamp: Date.now(),
            state: 'sent',
            info: true,
            attachments: [],
            reactions: {},
          });
          return 'done';
        }
        const chat = await this.singleChat(fp, false);
        if (chat.isRequest) await this.acceptChat(chat.id);
        await this.sendHandshake(bob, 'vc-contact-confirm');
        await this.addInfo(chat.id, t('info.joinedInvite', { name: this.contactName(fp) }));
        return 'ignore';
      }
      case 'vc-contact-confirm': {
        for (const b of [...this.bob.values()]) {
          if (b.stage !== 'confirm' || b.invite.group || p.signature !== b.invite.fingerprint) continue;
          await this.handshakeAvatar(p);
          await this.finishBob(b, t('info.connected'));
        }
        return 'ignore';
      }
      case 'vg-member-added': {
        const added = p.headers['chat-group-member-added'] ?? '';
        if (this.isSelfAddr(added)) {
          for (const b of [...this.bob.values()]) {
            if (
              b.stage === 'confirm' &&
              b.invite.group?.grpid === p.headers['chat-group-id'] &&
              p.signature === b.invite.fingerprint
            ) {
              await this.finishBob(b, t('info.youJoined'));
            }
          }
        }
        return 'propagate';
      }
      case 'vg-member-added-received':
      case 'vc-contact-confirm-received':
        return 'done';
      default:
        return 'ignore';
    }
  }

  private async finishBob(b: BobState, info: string) {
    const c = this.contacts.get(b.invite.fingerprint);
    if (c) await this.saveContact({ ...c, verified: true });
    this.bob.delete(b.id);
    await this.store.delete(`bob/${b.id}`);
    await this.addInfo(b.chatId, info);
  }

  // ---------------------------------------------------------------- IMAP loop

  start() {
    if (this.abort) return;
    this.abort = new AbortController();
    this.startLoops();
    this.scheduleEphemeral();
    for (const id of this.webxdcQueue) void this.flushWebxdc(id).catch(e => console.warn('webxdc update not sent', e));
  }

  /** Deletes this profile from the browser; `blocked` as in Store.destroy(). */
  async deleteProfile(blocked: () => void) {
    this.stop();
    await this.store.settled();
    // Our own open connection would block the deletion.
    this.store.close();
    await Store.destroy(blocked);
  }

  stop() {
    this.abort?.abort();
    this.abort = undefined;
    this.loops.clear();
    clearTimeout(this.ephemeralTimeout);
  }

  /** Like core's scheduler: one INBOX loop per relay. */
  private startLoops() {
    const signal = this.abort?.signal;
    if (!signal) return;
    const addrs = this.selfAddrs();
    for (const [addr, loop] of this.loops) {
      if (!addrs.includes(addr)) {
        loop.abort();
        this.loops.delete(addr);
      }
    }
    for (const addr of addrs.filter(a => !this.loops.has(a))) {
      const loop = new AbortController();
      signal.addEventListener('abort', () => loop.abort(), { once: true });
      this.loops.set(addr, loop);
      void this.run(addr, loop.signal);
    }
  }

  /** Interrupts IDLE so new messages are fetched immediately. */
  poke() {
    for (const wake of this.wakers) wake();
  }

  private async flushQueue(imap: ImapClient, addr: string, key: 'seenQueue' | 'deleteQueue') {
    const queued = this[key].get(addr);
    if (!queued?.size) return;
    const uids = [...queued].sort((a, b) => a - b);
    if (key === 'seenQueue') await imap.markSeen(uids);
    else await imap.deleteUids(uids);
    for (const uid of uids) queued.delete(uid);
    await this.saveQueue(key);
  }

  /** Like core's ephemeral_loop: wakes up for the next message that expires. */
  private scheduleEphemeral() {
    clearTimeout(this.ephemeralTimeout);
    if (!this.abort) return;
    let next = Infinity;
    for (const list of this.messages.values())
      for (const m of list) if (m.ephemeralAt && m.ephemeralAt < next) next = m.ephemeralAt;
    if (next === Infinity) return;
    // setTimeout overflows above 2^31 ms; a timer of a year just wakes up earlier and reschedules.
    this.ephemeralTimeout = setTimeout(
      () => void this.deleteExpired(),
      Math.min(Math.max(0, next - Date.now()), 2 ** 31 - 1),
    );
  }

  /** Like core's delete_expired_messages(): here and, for messages still on the server, there. */
  private async deleteExpired() {
    const now = Date.now();
    const expired = [...this.messages.values()].flat().filter(m => m.ephemeralAt && m.ephemeralAt <= now);
    let queued = false;
    for (const m of expired) {
      if (m.serverUid) queued = this.queueUid(this.deleteQueue, m.serverUid) || queued;
      await this.deleteLocally(m.id);
    }
    if (queued) {
      await this.saveQueue('deleteQueue');
      this.poke();
    }
    this.scheduleEphemeral();
  }

  /** Like core's start_ephemeral_timer(): the countdown starts once a message was seen. */
  private async startTimers(msgs: Message[]) {
    const now = Date.now();
    const started = msgs
      .filter(m => m.ephemeralTimer && !m.ephemeralAt)
      .map(m => ({ ...m, ephemeralAt: now + m.ephemeralTimer! * 1000 }));
    if (started.length) await this.replaceMessages(started[0].chatId, started);
  }

  /** Like core's receive_imf(): only members change pins; Postmännche also keeps them to their chat. */
  private async applyPin(p: ParsedMessage, target: Message, chat: Chat, from: string) {
    const member = from === 'self' || chat.left || chat.type !== 'group' || chat.members.includes(from);
    if (member && pinnable(target))
      await this.saveMessage({ ...target, pinned: p.headers['chat-content'] === 'message-pinned' || undefined });
  }

  /**
   * Postmännche before pinning stored pin messages without their target and does not fetch mail
   * twice, so this applies them once from the copies still on the server.
   */
  private async repairPins(imap: ImapClient) {
    const found: { p: ParsedMessage; mid: string; from: string }[] = [];
    // Pin messages carry no attachment; this leaves out the large mails.
    await imap.fetchUids(await imap.searchSmall(65_536), async m => {
      let p: ParsedMessage;
      try {
        p = parseMessage(m.body, this.parseContext());
      } catch {
        return;
      }
      const content = p.headers['chat-content'];
      const mid = stripMid(p.headers['message-id']);
      if ((content !== 'message-pinned' && content !== 'message-unpinned') || !mid || !p.encrypted || !p.signature)
        return;
      const own = this.isSelfAddr(p.from.addr);
      if (own ? p.signature !== this.config.fingerprint : !this.contacts.get(p.signature)) return;
      found.push({ p, mid, from: own ? 'self' : p.signature });
    });
    found.sort((a, b) => this.timestamp(a.p) - this.timestamp(b.p));
    for (const { p, mid, from } of found) {
      const target = this.messageById(stripMid(p.headers['in-reply-to']));
      const chat = target && this.chats.get(target.chatId);
      if (!target || !chat) continue;
      await this.applyPin(p, target, chat, from);
      const stored = this.messageById(mid);
      if (stored && stored.chatId === chat.id) {
        await this.saveMessage({
          ...stored,
          info: true,
          text: this.systemInfo(p, from) ?? stored.text,
          replyTo: target.id,
          quote: undefined,
          attachments: [],
        });
        await this.deleteFiles([stored]);
      }
    }
    this.config.pinsRepaired = true;
    await this.saveConfig();
  }

  /** Sets disappearing messages for everyone in the chat, like core's set_ephemeral_timer(). */
  async setEphemeralTimer(chatId: string, seconds: number) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error('unknown chat');
    if ((chat.ephemeralTimer ?? 0) === seconds) return;
    if (chat.left) throw new Error(t('error.notMember'));
    const self = chat.type === 'self';
    const members = self ? [] : this.memberContacts(chat);
    if (chat.type === 'single' && !members.length) throw new Error(t('error.noKey'));
    // Set first, so that the system message carries the new Ephemeral-Timer header.
    chat.ephemeralTimer = seconds || undefined;
    chat.ephemeralSetAt = Date.now();
    await this.saveChat(chat);
    const headers: OutgoingMessage['headers'] = [
      { name: 'Chat-Version', value: '1.0', kind: 'raw' },
      { name: 'Chat-Content', value: 'ephemeral-timer-changed', kind: 'raw' },
    ];
    if (chat.type === 'group') headers.push(...this.groupHeaders(chat, members));
    const text = this.timerInfo(seconds, 'self');
    const mid = await this.sendToChat(chat, members, { text, headers });
    await this.saveMessage({
      id: mid,
      chatId,
      from: 'self',
      text,
      timestamp: Date.now(),
      addedAt: Date.now(),
      state: 'sent',
      info: true,
      attachments: [],
      reactions: {},
    });
  }

  /** Like core's stock_ephemeral_timer_changed(). */
  private timerInfo(seconds: number, from: string): string {
    const own = from === 'self';
    if (!seconds) return t(own ? 'info.youTimerOff' : 'info.timerOff', { name: this.contactName(from) });
    return t(own ? 'info.youTimer' : 'info.timer', { name: this.contactName(from), duration: formatDuration(seconds) });
  }

  /**
   * Applies the Ephemeral-Timer of a received message to its chat, like core's receive_imf(): only
   * from members and only if newer than the last change. Core's check against the sender's
   * previous message, which prevents rollbacks by senders who missed a change, needs References
   * and is left out.
   */
  private async applyTimer(p: ParsedMessage, chat: Chat, from: string) {
    const timer = ephemeralTimer(p);
    const visible = p.text || p.attachments.length || p.is_reaction || p.headers['chat-content'];
    if (!visible || (chat.ephemeralTimer ?? 0) === timer) return;
    const member = from === 'self' || chat.left || chat.type !== 'group' || chat.members.includes(from);
    const ts = this.timestamp(p);
    if (!member || ts < (chat.ephemeralSetAt ?? 0)) return;
    chat.ephemeralTimer = timer || undefined;
    chat.ephemeralSetAt = ts;
    await this.saveChat(chat);
    if (p.headers['chat-content'] !== 'ephemeral-timer-changed') {
      await this.saveMessage({
        id: `timer-${createId()}`,
        chatId: chat.id,
        from,
        text: this.timerInfo(timer, from),
        timestamp: ts,
        state: 'received',
        info: true,
        attachments: [],
        reactions: {},
      });
    }
  }

  private async run(addr: string, signal: AbortSignal) {
    let backoff = 2000;
    const main = () => addrEq(addr, this.config.addr);
    while (!signal.aborted) {
      const box = this.mailbox(addr);
      if (!box) return;
      let imap: ImapClient | undefined;
      try {
        if (main()) this.setStatus('connecting');
        imap = await this.imap(box.host);
        this.setLocalBridgeDown(addr, false);
        await imap.login(box.addr, box.password);
        await this.loadTurn(imap, box.addr);
        const sel = await imap.select('INBOX');
        if (sel.uidValidity !== box.uidValidity) {
          box.uidValidity = sel.uidValidity;
          box.lastUid = 0;
          this.seenQueue.delete(addr);
          this.deleteQueue.delete(addr);
          await this.saveConfig();
        }
        if (main()) this.setStatus('connected');
        backoff = 2000;
        if (main() && !this.config.pinsRepaired) await this.repairPins(imap);
        while (!signal.aborted) {
          // Registered before the flush: a poke while the queues are flushed skips the next IDLE instead of getting lost.
          const idleAbort = new AbortController();
          const onAbort = () => idleAbort.abort();
          signal.addEventListener('abort', onAbort, { once: true });
          this.wakers.add(onAbort);
          try {
            const toDelete: number[] = [];
            await this.flushQueue(imap, addr, 'seenQueue');
            await this.flushQueue(imap, addr, 'deleteQueue');
            if (main()) await this.flushMdns();
            await imap.fetchNewer(box.lastUid, async m => {
              if (await this.receive(m.body, { uid: m.uid, validity: box.uidValidity, relay: box.addr }))
                toDelete.push(m.uid);
              box.lastUid = Math.max(box.lastUid, m.uid);
              await this.saveConfig();
            });
            await imap.deleteUids(toDelete);
            await imap.idle(idleAbort.signal);
          } finally {
            signal.removeEventListener('abort', onAbort);
            this.wakers.delete(onAbort);
          }
        }
        await imap.logout();
      } catch (e) {
        imap?.close();
        if (signal.aborted) break;
        // Firefox closes the connections as soon as the page is left, before it stops the scripts.
        if (!leaving) console.warn('IMAP error', addr, e);
        if (main()) this.setStatus(`offline: ${e instanceof Error ? e.message : String(e)}`);
        // Asking 127.0.0.1 costs nothing, and mail should flow as soon as the user starts the bridge.
        const bridgeDown = e instanceof LocalBridgeDown;
        this.setLocalBridgeDown(addr, bridgeDown);
        await sleep(bridgeDown ? LOCAL_BRIDGE_RETRY : backoff, signal);
        if (!bridgeDown) backoff = Math.min(backoff * 2, 60_000);
      }
    }
    this.setLocalBridgeDown(addr, false);
    if (main()) this.setStatus('offline');
  }
}
