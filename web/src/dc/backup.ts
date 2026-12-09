import { t } from '../i18n';
import type { Database } from '../wasm/postmaennche_backup.js';
import { fetchWasm } from '../wasm';
import type { BackupAttachment, NewMessage } from './files';
import { avatarDataUrl } from './avatar';
import { SELF_CHAT, type AuthToken, type Chat, type Contact, type MessageState, type Relay } from './types';
import { toBase64 } from './base64';
import { isWebxdc, statusUpdate, type StatusUpdate } from './webxdc';

// Reads an unencrypted Delta Chat backup (`delta-chat-backup-*.tar`, see core src/imex.rs).

const DB_NAME = 'dc_database_backup.sqlite';
const MAX_BACKUP_VERSION = 5;
const MAX_BLOB = 10 * 1024 * 1024;
const MAX_MESSAGES_PER_CHAT = 2000;

const CONTACT_SELF = 1;
const CONTACT_INFO = 2;
const CONTACT_DEVICE = 5;
const CHAT_SINGLE = 100;
const CHAT_GROUP = 120;
const BLOCKED_YES = 1;
// Core's Contact::get_all() lists contacts from this origin on.
const ORIGIN_INCOMING_REPLY_TO = 0x100;
const BLOCKED_REQUEST = 2;
const STATE_IN_FRESH = 10;
const STATE_OUT_DRAFT = 19;

export interface BackupProfile {
  addr: string;
  password: string;
  host: string;
  displayName: string;
  avatar?: string;
  secretKey: string;
  publicKey: string;
  fingerprint: string;
  relays: string[];
  addedAt: number;
  /** The relays besides `addr`, and those removed, like core's transports and removed_transports. */
  extraRelays: Relay[];
  removedRelays: { addr: string; at: number }[];
  inviteNumber?: string;
  uidValidity: number;
  lastUid: number;
  contacts: Contact[];
  chats: Chat[];
  messages: NewMessage[];
  tokens: AuthToken[];
  seen: string[];
  /** Status updates of webxdc instances, by message id. */
  webxdc: Record<string, StatusUpdate[]>;
}

export type Progress = (text: string) => void;

interface TarEntry {
  offset: number;
  size: number;
}

export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

function cstr(b: Uint8Array): string {
  const end = b.indexOf(0);
  return new TextDecoder().decode(end < 0 ? b : b.subarray(0, end));
}

function octal(b: Uint8Array): number {
  if (b[0] & 0x80) {
    let n = 0;
    for (const x of b.subarray(1)) n = n * 256 + x;
    return n;
  }
  return parseInt(cstr(b).trim() || '0', 8);
}

/** Lists tar entries by reading only the 512-byte headers (ustar, GNU long names, pax). */
export async function listTar(readAt: ReadAt, total: number): Promise<Map<string, TarEntry>> {
  const entries = new Map<string, TarEntry>();
  let pos = 0;
  let longName: string | undefined;
  while (pos + 512 <= total) {
    const hdr = await readAt(pos, 512);
    if (hdr.every(b => b === 0)) break;
    const size = octal(hdr.subarray(124, 136));
    const type = String.fromCharCode(hdr[156] || 48);
    const data = pos + 512;
    pos = data + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = cstr(await readAt(data, size));
      continue;
    }
    if (type === 'x') {
      const pax = new TextDecoder().decode(await readAt(data, size));
      longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(pax)?.[1] ?? longName;
      continue;
    }
    const prefix = cstr(hdr.subarray(345, 500));
    const name = longName ?? (prefix ? `${prefix}/` : '') + cstr(hdr.subarray(0, 100));
    longName = undefined;
    if (type === '0' || type === '\0') entries.set(name, { offset: data, size });
  }
  return entries;
}

export type SqlValue = number | string | Uint8Array | null;

function rows(db: Database, sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
  return db.rows(sql, params) as Record<string, SqlValue>[];
}

/** Like core's `Params`: a newline inside a value is stored as an empty line before the continuation. */
function params(raw: SqlValue): Map<string, string> {
  const map = new Map<string, string>();
  const lines = String(raw ?? '').split('\n');
  for (let n = 0; n < lines.length; n++) {
    const i = lines[n].indexOf('=');
    if (i <= 0) continue;
    const key = lines[n].slice(0, i);
    let value = lines[n].slice(i + 1);
    while (lines[n + 1] === '') {
      value += `\n${lines[n + 2] ?? ''}`;
      n += 2;
    }
    map.set(key, value);
  }
  return map;
}

function messageId(raw: SqlValue): string | undefined {
  const v = str(raw).trim();
  return (v.match(/<([^>]+)>/)?.[1] ?? v.split(/\s+/)[0]) || undefined;
}

const str = (v: SqlValue) => (v == null ? '' : String(v));
const num = (v: SqlValue) => Number(v ?? 0);
const isIp = (host: string) => /^[\d.]+$|:/.test(host);

/** A relay from core's login parameters, as stored in the transports table and sent in sync messages. */
export function relayFromCore(entered: unknown, configured: unknown, addedAt: number): Relay | undefined {
  const c = configured as {
    addr?: unknown;
    imap?: { connection?: { host?: unknown } }[];
    imap_password?: unknown;
  } | null;
  if (typeof c?.addr !== 'string' || typeof c.imap_password !== 'string' || !Array.isArray(c.imap) || !c.imap.length)
    return undefined;
  const addr = c.addr.toLowerCase();
  const imapHost = c.imap[0]?.connection?.host;
  // Core may have connected to an IP address; the bridge and TLS need the name.
  const host = typeof imapHost === 'string' && imapHost && !isIp(imapHost) ? imapHost : addr.split('@')[1];
  return { addr, password: c.imap_password, host, addedAt, uidValidity: 0, lastUid: 0, entered, configured };
}

function messageState(state: number, incoming: boolean): MessageState {
  if (incoming) return 'received';
  if (state === 28) return 'read';
  if (state === 26) return 'sent';
  return 'failed';
}

let sqlite: Promise<typeof import('../wasm/postmaennche_backup.js')> | undefined;

/** Opens an in-memory SQLite database; the module is only loaded for imports and exports. */
export async function openDatabase(bytes?: Uint8Array): Promise<Database> {
  sqlite ??= import('../wasm/postmaennche_backup.js').then(async m => {
    const url = new URL('../wasm/postmaennche_backup_bg.wasm', import.meta.url);
    await m.default({ module_or_path: fetchWasm(url, 'postmaennche_backup_bg.wasm') });
    return m;
  });
  return new (await sqlite).Database(bytes);
}

export async function readBackup(
  readAt: ReadAt,
  total: number,
  importKey: (
    secretB64: string,
    addr: string,
    relays: string[],
  ) => { secret: string; public: string; fingerprint: string },
  keyInfo: (
    addr: string,
    keyB64: string,
  ) => { fingerprint: string; key: string; relays: string[] | null; can_encrypt: boolean },
  progress: Progress,
): Promise<BackupProfile> {
  progress(t('backup.reading'));
  const entries = await listTar(readAt, total);
  const dbEntry = entries.get(DB_NAME);
  if (!dbEntry) throw new Error(t('backup.notBackup'));
  const header = await readAt(dbEntry.offset, 16);
  if (cstr(header) !== 'SQLite format 3') throw new Error(t('backup.encrypted'));

  progress(t('backup.opening'));
  const db = await openDatabase(await readAt(dbEntry.offset, dbEntry.size));
  try {
    const config = new Map(rows(db, 'SELECT keyname, value FROM config').map(r => [str(r.keyname), str(r.value)]));
    if (num(config.get('backup_version') ?? null) > MAX_BACKUP_VERSION) {
      throw new Error(t('backup.tooNew'));
    }
    const addr = (config.get('configured_addr') ?? '').toLowerCase();
    if (!addr || config.get('configured') !== '1') throw new Error(t('backup.notConfigured'));

    const transports = rows(
      db,
      'SELECT id, addr, entered_param, configured_param, add_timestamp, is_published FROM transports',
    );
    const transport = transports.find(t => str(t.addr).toLowerCase() === addr);
    if (!transport) throw new Error(t('backup.noLogin', { addr }));
    const login = JSON.parse(str(transport.configured_param));
    const password = String(login.imap_password ?? '');
    const imapHost = String(login.imap?.[0]?.connection?.host ?? '');
    const host = imapHost && !isIp(imapHost) ? imapHost : addr.split('@')[1];
    const relays = transports.filter(t => num(t.is_published)).map(t => str(t.addr).toLowerCase());

    const keyRow = rows(db, 'SELECT private_key FROM keypairs WHERE id = ?', [num(config.get('key_id') ?? null)])[0];
    if (!keyRow) throw new Error(t('backup.noKey'));
    const secretKey = toBase64(keyRow.private_key as Uint8Array);
    const self = importKey(secretKey, addr, relays.length ? relays : [addr]);

    const inbox = (id: number) =>
      rows(db, 'SELECT uidvalidity, uid_next FROM imap_sync WHERE transport_id = ? AND folder = ?', [id, 'INBOX'])[0];
    const sync = inbox(num(transport.id));
    const json = (v: SqlValue) => {
      try {
        return JSON.parse(str(v));
      } catch {
        return undefined;
      }
    };
    const extraRelays = transports
      .filter(r => r !== transport && num(r.is_published))
      .flatMap(r => {
        const relay = relayFromCore(json(r.entered_param), json(r.configured_param), num(r.add_timestamp));
        const state = inbox(num(r.id));
        return relay
          ? [{ ...relay, uidValidity: num(state?.uidvalidity), lastUid: Math.max(0, num(state?.uid_next) - 1) }]
          : [];
      });
    let removedRelays: { addr: string; at: number }[] = [];
    try {
      removedRelays = rows(db, 'SELECT addr, remove_timestamp FROM removed_transports').map(r => ({
        addr: str(r.addr).toLowerCase(),
        at: num(r.remove_timestamp),
      }));
    } catch {
      // Backups from before multi-relay have no such table.
    }

    progress(t('backup.contacts'));
    const fpById = new Map<number, string>([[CONTACT_SELF, 'self']]);
    const contacts: Contact[] = [];
    const avatarFiles = new Map<Contact | Chat, { file: string; at: number }>();
    const contactRows = rows(
      db,
      `SELECT c.id, c.name, c.authname, c.addr, c.origin, c.blocked, c.verifier, c.last_seen, c.param, k.public_key
      FROM contacts c JOIN public_keys k ON k.fingerprint = c.fingerprint
      WHERE c.id > 9 AND c.fingerprint != ''`,
    );
    for (const r of contactRows) {
      try {
        const info = keyInfo(str(r.addr), toBase64(r.public_key as Uint8Array));
        if (!info.can_encrypt || info.fingerprint === self.fingerprint) continue;
        fpById.set(num(r.id), info.fingerprint);
        const p = params(r.param);
        const contact: Contact = {
          fingerprint: info.fingerprint,
          addr: str(r.addr).toLowerCase(),
          name: str(r.authname),
          nickname: str(r.name) || undefined,
          publicKey: info.key,
          relays: info.relays?.length ? info.relays : [str(r.addr).toLowerCase()],
          verified: num(r.verifier) !== 0,
          blocked: num(r.blocked) === BLOCKED_YES,
          hidden: num(r.origin) < ORIGIN_INCOMING_REPLY_TO || undefined,
          lastSeen: num(r.last_seen) * 1000 || undefined,
        };
        contacts.push(contact);
        const avatar = p.get('i');
        if (avatar) avatarFiles.set(contact, { file: avatar.split('/').pop()!, at: Number(p.get('J') ?? 0) * 1000 });
      } catch (e) {
        console.warn('skipping contact with unusable key', r.addr, e);
      }
    }

    progress(t('backup.chats'));
    const chats: Chat[] = [];
    const chatIdMap = new Map<number, string>();
    const members = new Map<number, number[]>();
    for (const r of rows(
      db,
      'SELECT chat_id, contact_id FROM chats_contacts WHERE add_timestamp >= remove_timestamp',
    )) {
      members.set(num(r.chat_id), [...(members.get(num(r.chat_id)) ?? []), num(r.contact_id)]);
    }
    const chatRows = rows(
      db,
      'SELECT id, type, name, grpid, blocked, param, archived, ephemeral_timer, created_timestamp FROM chats WHERE id > 9 AND type IN (?, ?) AND blocked != ?',
      [CHAT_SINGLE, CHAT_GROUP, BLOCKED_YES],
    );
    for (const r of chatRows) {
      const ids = members.get(num(r.id)) ?? [];
      const fps = ids.map(id => fpById.get(id)).filter((fp): fp is string => !!fp && fp !== 'self');
      const visibility =
        num(r.archived) === 1 ? ('archived' as const) : num(r.archived) === 2 ? ('pinned' as const) : undefined;
      const base = {
        name: str(r.name),
        isRequest: num(r.blocked) === BLOCKED_REQUEST,
        lastActivity: 0,
        unread: 0,
        visibility,
        createdAt: num(r.created_timestamp) * 1000 || undefined,
        ephemeralTimer: num(r.ephemeral_timer) || undefined,
      };
      if (num(r.type) === CHAT_SINGLE && params(r.param).get('K') === '1') {
        chats.push({ ...base, id: SELF_CHAT, type: 'self', name: '', members: [], left: false });
        chatIdMap.set(num(r.id), SELF_CHAT);
      } else if (num(r.type) === CHAT_SINGLE) {
        if (ids.includes(CONTACT_DEVICE) || fps.length !== 1) continue;
        chats.push({
          ...base,
          id: `c-${fps[0]}`,
          type: 'single',
          name: '',
          contact: fps[0],
          members: fps,
          left: false,
        });
        chatIdMap.set(num(r.id), `c-${fps[0]}`);
      } else {
        if (!str(r.grpid)) continue;
        const id = `g-${str(r.grpid)}`;
        const p = params(r.param);
        const chat: Chat = {
          ...base,
          id,
          type: 'group',
          grpid: str(r.grpid),
          members: fps,
          left: !ids.includes(CONTACT_SELF),
          unpromoted: p.get('U') === '1' || undefined,
        };
        chats.push(chat);
        const image = p.get('i');
        if (image) avatarFiles.set(chat, { file: image.split('/').pop()!, at: Number(p.get('J') ?? 0) * 1000 });
        chatIdMap.set(num(r.id), id);
      }
    }

    progress(t('backup.messages'));
    const reactions = new Map<number, Record<string, string>>();
    for (const r of rows(db, 'SELECT msg_id, contact_id, reaction FROM reactions')) {
      const fp = fpById.get(num(r.contact_id));
      if (fp && str(r.reaction))
        reactions.set(num(r.msg_id), { ...reactions.get(num(r.msg_id)), [fp]: str(r.reaction) });
    }
    const readBy = new Map<number, Record<string, number>>();
    for (const r of rows(db, 'SELECT msg_id, contact_id, timestamp_sent FROM msgs_mdns')) {
      const fp = fpById.get(num(r.contact_id));
      if (fp) readBy.set(num(r.msg_id), { ...readBy.get(num(r.msg_id)), [fp]: num(r.timestamp_sent) * 1000 });
    }
    const blobs = new Map<string, TarEntry>();
    for (const [name, e] of entries) if (name.startsWith('blobs_backup/')) blobs.set(name.split('/').pop()!, e);
    for (const [owner, { file, at }] of avatarFiles) {
      const blob = blobs.get(file);
      owner.avatar =
        blob && blob.size <= MAX_BLOB ? avatarDataUrl(toBase64(await readAt(blob.offset, blob.size))) : undefined;
      owner.avatarAt = owner.avatar ? at || undefined : undefined;
    }

    const messages: NewMessage[] = [];
    const idByDc = new Map<number, string>();
    const chatById = new Map(chats.map(c => [c.id, c]));
    // Backups of older core versions have no pinned column.
    const pinned = rows(db, "SELECT 1 FROM pragma_table_info('msgs') WHERE name = 'pinned'").length
      ? 'pinned'
      : '0 AS pinned';
    for (const [dcId, chatId] of chatIdMap) {
      const chat = chatById.get(chatId)!;
      const msgRows = rows(
        db,
        `SELECT id, rfc724_mid, from_id, timestamp, timestamp_rcvd, state, type, txt, param, mime_in_reply_to, ${pinned}, ephemeral_timer, ephemeral_timestamp,
        (SELECT o.rfc724_mid FROM msgs o WHERE o.id = msgs.starred AND msgs.starred > 0) AS saved_from FROM msgs
        WHERE chat_id = ? AND hidden = 0 AND state != ? ORDER BY timestamp DESC, id DESC LIMIT ?`,
        [dcId, STATE_OUT_DRAFT, MAX_MESSAGES_PER_CHAT],
      );
      for (const r of msgRows.reverse()) {
        const fromId = num(r.from_id);
        const from = fromId === CONTACT_INFO ? 'self' : fpById.get(fromId);
        if (!from) continue;
        const p = params(r.param);
        const info = fromId === CONTACT_INFO || (p.has('S') && p.get('S') !== '0');
        const attachments: BackupAttachment[] = [];
        const file = p.get('f');
        const blob = file ? blobs.get(file.split('/').pop()!) : undefined;
        if (blob && blob.size <= MAX_BLOB) {
          attachments.push({
            filename: p.get('v') || file!.split('/').pop()!,
            mime: p.get('m') || 'application/octet-stream',
            read: () => readAt(blob.offset, blob.size),
            width: Number(p.get('w')) || undefined,
            height: Number(p.get('h')) || undefined,
            // Core's Viewtype::Voice and Param::Duration.
            voice: num(r.type) === 41 || undefined,
            duration: Number(p.get('d')) || undefined,
          });
        }
        const text =
          str(r.txt) || (file && !blob ? t('backup.notImported', { name: p.get('v') ?? file.split('/').pop()! }) : '');
        if (!text && !attachments.length) continue;
        const timestamp = num(r.timestamp) * 1000;
        const incoming = from !== 'self';
        const quote = p.get('q');
        const id = str(r.rfc724_mid) || `backup-${num(r.id)}`;
        idByDc.set(num(r.id), id);
        // Core's webxdc info messages (S=32) lead to their instance, like pin info messages.
        const webxdcInfo = p.get('S') === '32';
        // Core's Viewtype::Call, its text is made from the state.
        const secs = (k: string) => Number(p.get(k)) * 1000 || undefined;
        const call =
          num(r.type) === 71
            ? {
                video: p.get('z') === '1',
                acceptedAt: secs('E'),
                endedAt: secs('H'),
                canceled: p.has('F') || undefined,
              }
            : undefined;
        const instance = attachments.some(a => isWebxdc(a.filename));
        messages.push({
          id,
          chatId,
          from,
          text: call ? '' : text,
          call,
          timestamp,
          // Pin info messages (S=71, 72) lead to the pinned message, like quotes.
          quote,
          replyTo:
            (quote !== undefined && !p.has('a')) || p.get('S') === '71' || p.get('S') === '72' || webxdcInfo
              ? messageId(r.mime_in_reply_to)
              : undefined,
          webxdcInfo: webxdcInfo || undefined,
          webxdc: instance
            ? {
                summary: p.get('N'),
                summaryAt: Number(p.get('Q')) * 1000 || undefined,
                document: p.get('R'),
                documentAt: Number(p.get('W')) * 1000 || undefined,
              }
            : undefined,
          state: info ? 'received' : messageState(num(r.state), incoming),
          info: info || undefined,
          attachments,
          reactions: reactions.get(num(r.id)) ?? {},
          addedAt: incoming && num(r.timestamp_rcvd) ? num(r.timestamp_rcvd) * 1000 : undefined,
          readBy: readBy.get(num(r.id)),
          pinned: num(r.pinned) === 1 || undefined,
          ephemeralTimer: num(r.ephemeral_timer) || undefined,
          ephemeralAt: num(r.ephemeral_timestamp) * 1000 || undefined,
          savedFrom: chatId === SELF_CHAT ? str(r.saved_from) || undefined : undefined,
        });
        chat.lastActivity = Math.max(chat.lastActivity, timestamp);
        if (incoming && !info && num(r.state) === STATE_IN_FRESH) chat.unread += 1;
      }
      if (!chat.lastActivity) chat.lastActivity = Date.now();
    }

    const webxdc: Record<string, StatusUpdate[]> = {};
    if (rows(db, "SELECT 1 FROM sqlite_master WHERE name = 'msgs_status_updates'").length) {
      for (const r of rows(db, 'SELECT msg_id, update_item FROM msgs_status_updates ORDER BY id')) {
        const id = idByDc.get(num(r.msg_id));
        let update: StatusUpdate | undefined;
        try {
          update = statusUpdate(JSON.parse(str(r.update_item)));
        } catch {
          update = undefined;
        }
        if (id && update) (webxdc[id] ??= []).push(update);
      }
    }

    const selfAvatar = blobs.get((config.get('selfavatar') ?? '').split('/').pop()!);
    const avatar =
      selfAvatar && selfAvatar.size <= MAX_BLOB
        ? avatarDataUrl(toBase64(await readAt(selfAvatar.offset, selfAvatar.size)))
        : undefined;
    const tokens = rows(db, 'SELECT namespc, foreign_key, token, timestamp FROM tokens ORDER BY timestamp');
    const inviteNumber = tokens.filter(t => num(t.namespc) === 100 && !str(t.foreign_key)).pop()?.token as
      string | undefined;
    return {
      addr,
      password,
      host,
      displayName: config.get('displayname') ?? '',
      avatar,
      secretKey: self.secret,
      publicKey: self.public,
      fingerprint: self.fingerprint,
      relays,
      addedAt: num(transport.add_timestamp),
      extraRelays,
      removedRelays,
      inviteNumber,
      uidValidity: num(sync?.uidvalidity),
      lastUid: Math.max(0, num(sync?.uid_next) - 1),
      contacts,
      chats,
      messages,
      tokens: tokens
        .filter(t => num(t.namespc) === 110)
        .map(t => {
          const grpid = str(t.foreign_key);
          const number = tokens.filter(n => num(n.namespc) === 100 && str(n.foreign_key) === grpid).pop()?.token;
          return {
            token: str(t.token),
            grpid,
            created: num(t.timestamp) * 1000,
            invitenumber: number && number !== inviteNumber ? str(number) : undefined,
          };
        }),
      seen: rows(db, "SELECT rfc724_mid FROM msgs WHERE rfc724_mid != '' ORDER BY id DESC LIMIT 2000").map(r =>
        str(r.rfc724_mid),
      ),
      webxdc,
    };
  } finally {
    db.free();
  }
}

export function fileReader(file: Blob): ReadAt {
  return async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
}
