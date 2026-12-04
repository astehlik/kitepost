import { NoRelayReachable, onFirstWorkingRelay, RELAY_CANDIDATES } from '../dc/autorelay';
import { DcClient } from '../dc/client';
import { createHandoff, handoffState, HandoffTooLarge } from '../dc/handoff';
import { provideBackup } from '../dc/transfer';
import { instanceOf, transferLink } from '../dc/transfer-link';
import type { Chat } from '../dc/types';
import { t } from '../i18n';
import { ImapClient } from '../net/imap';
import { qrSvg } from '../wasm';
import { dialog, flashLabel, h, trustedSvg } from './dom';
import { DEFAULT_RELAY, handoffBase } from './config';
import { avatar, avatarPicker, busyClick, chatAvatar, field, randomAlnum, searchList } from './widgets';

/** A new random address on the first candidate relay that answers through the bridge. */
export function createOnAnyRelay<T>(bridgeUrl: string, hosts: readonly string[], use: (host: string) => Promise<T>) {
  const probe = async (host: string) => { (await ImapClient.connect(bridgeUrl, host, 993, 10_000)).close(); };
  return onFirstWorkingRelay(hosts, probe, use)
    .catch(e => { throw e instanceof NoRelayReachable ? new Error(t('setup.noRelay')) : e; });
}

/** A QR code that moves this profile to Delta Chat on a phone; polling stops when `signal` aborts. */
export function phoneSetup(client: DcClient, signal: AbortSignal): HTMLElement {
  const box = h('div', { class: 'phone-setup' });
  const newCode = () => h('button', { type: 'button', onclick: () => void show() }, t('phone.newCode'));
  const show = async () => {
    const status = h('p', { class: 'hint' }, t('phone.preparing'));
    box.replaceChildren(status);
    try {
      const handoff = await createHandoff(handoffBase(), client, share => {
        status.textContent = t('phone.uploading', { percent: Math.round(share * 100) });
      });
      box.replaceChildren(h('div', { class: 'qr' }, trustedSvg(qrSvg(handoff.url))),
        h('p', { class: 'hint' }, t('phone.waiting')),
        h('p', { class: 'hint' }, h('a', { href: handoff.url, target: '_blank', rel: 'noopener noreferrer' }, t('phone.thisDevice'))));
      while (!signal.aborted) {
        await new Promise(r => setTimeout(r, 2000));
        if (signal.aborted) return;
        const state = await handoffState(handoff).catch(() => 'waiting');
        if (state === 'fetched') {
          void client.markSecured();
          return box.replaceChildren(h('p', { class: 'ok' }, t('phone.fetched')));
        }
        if (state === 'expired') return box.replaceChildren(h('p', {}, t('phone.expired')), newCode());
      }
    } catch (e) {
      console.warn('handoff failed', e);
      if (e instanceof HandoffTooLarge) {
        const mb = (n: number) => String(Math.ceil(n / 1024 / 1024));
        return box.replaceChildren(h('p', { class: 'error' }, t('phone.tooLarge', { size: mb(e.size), max: mb(e.max) })),
          h('button', { type: 'button', onclick: () => exportDialog(client) }, t('profile.export')));
      }
      box.replaceChildren(h('p', { class: 'error' }, t('phone.failed')), newCode());
    }
  };
  void show();
  const handoff = h('div', {}, h('p', {}, t('phone.text')), box);
  return h('div', {}, handoff, secondDevice(client, signal, handoff));
}

/**
 * For Delta Chat apps that add a second device through the relay's iroh relay; hidden without one.
 * While its code is shown, `handoff` is hidden.
 */
export function secondDevice(client: DcClient, signal: AbortSignal, handoff: HTMLElement): HTMLElement {
  const box = h('div', { class: 'phone-setup second-device', hidden: true });
  const offer = (relayUrl: string) => {
    handoff.hidden = false;
    box.replaceChildren(h('button', { type: 'button', class: 'link', onclick: () => void start(relayUrl) }, t('phone.secondDevice')));
  };
  const start = async (relayUrl: string) => {
    const stop = new AbortController();
    const abort = () => stop.abort();
    signal.addEventListener('abort', abort, { once: true });
    const status = h('p', { class: 'hint' }, t('phone.preparing'));
    const back = h('button', { type: 'button', class: 'link', onclick: () => { stop.abort(); offer(relayUrl); } }, t('phone.cameraCode'));
    handoff.hidden = true;
    box.replaceChildren(h('p', {}, t('phone.secondDeviceNote')), status, h('p', {}, back));
    try {
      const { blob } = await client.exportBackup();
      const shown = (qr: string) => {
        const copy: HTMLButtonElement = h('button', {
          type: 'button', onclick: () => navigator.clipboard.writeText(qr).then(() => flashLabel(copy, t('invite.copied')), () => {}),
        }, t('phone.copyCode'));
        box.insertBefore(h('div', { class: 'qr' }, trustedSvg(qrSvg(qr))), status);
        box.insertBefore(h('p', {}, copy), status);
        status.textContent = t('phone.waitingPhone');
      };
      await provideBackup(relayUrl, blob, shown,
        (sent, total) => { status.textContent = t('phone.sending', { percent: Math.round((sent / total) * 100) }); }, stop.signal);
      void client.markSecured();
      box.replaceChildren(h('p', { class: 'ok' }, t('phone.transferred')));
    } catch (e) {
      if (stop.signal.aborted) return;
      console.warn('second device transfer failed', e);
      offer(relayUrl);
      box.prepend(h('p', { class: 'error' }, t('phone.transferFailed')));
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };
  void client.irohRelay().then(relayUrl => {
    if (!relayUrl || signal.aborted) return;
    offer(relayUrl);
    box.hidden = false;
  }, () => {});
  return box;
}

export const TRANSFER_BASE = 'kitepost.transferBase';

/** Offers the profile to another Kitepost, or a patched Delta Chat, through the relay's iroh relay. */
export function transferDialog(client: DcClient) {
  const stop = new AbortController();
  const own = new URL('./', location.href).href;
  const base = h('input', { type: 'text', inputmode: 'url', spellcheck: 'false', value: localStorage.getItem(TRANSFER_BASE) ?? own });
  const qr = h('div', { class: 'qr' });
  const link = h('input', { type: 'text', readonly: true, 'aria-label': t('transfer.link'), onfocus: (e: Event) => (e.target as HTMLInputElement).select() });
  const foreign = h('p', { class: 'warning callout', hidden: true }, t('transfer.foreign'));
  const badBase = h('p', { class: 'error', hidden: true }, t('transfer.badBase'));
  let code = '';
  const copy = (label: string, text: () => string): HTMLButtonElement => {
    const button: HTMLButtonElement = h('button', {
      type: 'button', onclick: () => navigator.clipboard.writeText(text()).then(() => flashLabel(button, t('invite.copied')), () => {}),
    }, label);
    return button;
  };
  const copyLink = copy(t('transfer.copyLink'), () => link.value);
  const codeBox = h('div', { class: 'transfer-code', hidden: true }, qr, link,
    h('div', { class: 'row' }, copyLink, copy(t('transfer.copyCode'), () => code)),
    field(t('transfer.instance'), base, t('transfer.instanceHint')), foreign, badBase);
  const update = () => {
    let url: string;
    try {
      url = transferLink(base.value.trim(), code);
    } catch {
      badBase.hidden = false;
      qr.hidden = link.hidden = copyLink.hidden = foreign.hidden = true;
      return;
    }
    badBase.hidden = true;
    qr.hidden = link.hidden = copyLink.hidden = false;
    qr.replaceChildren(trustedSvg(qrSvg(url)));
    link.value = url;
    const isOwn = instanceOf(url) === instanceOf(own);
    foreign.hidden = isOwn;
    if (isOwn) localStorage.removeItem(TRANSFER_BASE);
    else localStorage.setItem(TRANSFER_BASE, base.value.trim());
  };
  base.addEventListener('input', () => { if (code) update(); });
  const status = h('p', { class: 'hint' }, t('phone.preparing'));
  const start = async () => {
    status.className = 'hint';
    status.textContent = t('phone.preparing');
    try {
      const relayUrl = await client.irohRelay().catch(() => undefined);
      if (!relayUrl) {
        status.textContent = t('transfer.unsupported');
        return;
      }
      const { blob } = await client.exportBackup();
      await provideBackup(relayUrl, blob, c => {
        code = c;
        codeBox.hidden = false;
        update();
        status.textContent = t('transfer.waiting');
      }, (sent, total) => { status.textContent = t('phone.sending', { percent: Math.round((sent / total) * 100) }); }, stop.signal);
      if (stop.signal.aborted) return;
      void client.markSecured();
      codeBox.hidden = true;
      status.className = 'ok';
      status.textContent = t('transfer.done');
    } catch (e) {
      if (stop.signal.aborted) return;
      console.warn('transfer failed', e);
      codeBox.hidden = true;
      status.className = 'error';
      status.textContent = t('transfer.failed');
      status.after(h('button', { type: 'button', onclick: (ev: Event) => { (ev.currentTarget as Element).remove(); void start(); } }, t('phone.newCode')));
    }
  };
  const dlg = dialog(t('transfer.title'), h('div', { class: 'invite transfer' }, h('p', {}, t('transfer.text')), codeBox, status),
    [{ label: t('close'), primary: true }]);
  dlg.addEventListener('close', () => stop.abort());
  void start();
}

export function phoneDialog(client: DcClient) {
  const polling = new AbortController();
  const dlg = dialog(t('profile.phone'), h('div', { class: 'invite' }, phoneSetup(client, polling.signal)),
    [{ label: t('close'), primary: true }]);
  dlg.addEventListener('close', () => polling.abort());
}

export async function showInvite(client: DcClient, chatId?: string) {
  const link = await client.inviteLink(chatId);
  const body = h('div', { class: 'invite' },
    h('p', {}, t(chatId ? 'invite.groupText' : 'invite.myText')),
    h('div', { class: 'qr' }, trustedSvg(qrSvg(link))),
    h('input', { type: 'text', readonly: true, value: link, 'aria-label': t('invite.link'), onfocus: (e: Event) => (e.target as HTMLInputElement).select() }));
  dialog(t(chatId ? 'invite.groupTitle' : 'invite.myTitle'), body, [
    {
      label: t('invite.copy'), onClick: async button => {
        try {
          await navigator.clipboard.writeText(link);
          flashLabel(button, t('invite.copied'));
        } catch {
          body.querySelector('input')?.select();
          flashLabel(button, t('invite.copyFailed'));
        }
        return false;
      },
    },
    { label: t('close'), primary: true },
  ]);
}

/** Like Delta Chat's "Edit relay", for the password only. */
export function editRelayDialog(client: DcClient, addr: string) {
  const password = h('input', { type: 'password', autocomplete: 'new-password' });
  const first = addr === client.config.addr;
  dialog(t('relays.editTitle', { addr }), h('div', {}, h('p', {}, t('relays.editText')), field(t('setup.password'), password),
    first ? h('p', { class: 'hint' }, t('relays.editFirst')) : null), [
    { label: t('cancel') },
    { label: t('save'), primary: true, onClick: () => client.changeRelayPassword(addr, password.value) },
  ]);
  password.focus();
}

/** Like the setup: a new random address on a chatmail relay, or the login of an existing address. */
export function addRelayDialog(client: DcClient) {
  const relay = h('input', { type: 'text', spellcheck: 'false', placeholder: DEFAULT_RELAY || t('setup.relayAutoPlaceholder') });
  const existing = h('input', { type: 'checkbox' });
  const addr = h('input', { type: 'text', inputmode: 'email', spellcheck: 'false', placeholder: 'you@example.org', autocomplete: 'off' });
  const password = h('input', { type: 'password', autocomplete: 'new-password' });
  const relayField = field(t('setup.relay'), relay, DEFAULT_RELAY ? t('setup.relayHint') : t('setup.relayHintAuto'));
  const existingFields = h('div', { class: 'existing', hidden: true }, field(t('setup.email'), addr), field(t('setup.password'), password));
  existing.addEventListener('change', () => {
    existingFields.hidden = !existing.checked;
    relayField.hidden = existing.checked;
  });
  dialog(t('relays.add'), h('div', {}, h('p', {}, t('relays.addText')), relayField,
    h('div', { class: 'remember' }, h('label', { class: 'check' }, existing, t('relays.existing'))), existingFields), [
    { label: t('cancel') },
    {
      label: t('relays.add'), primary: true, onClick: () => existing.checked
        ? client.addRelay(addr.value, password.value)
        : addNewRelay(client, relay.value.trim().toLowerCase() || DEFAULT_RELAY),
    },
  ]);
  relay.focus();
}

export function addNewRelay(client: DcClient, host: string) {
  const add = (h: string) => client.addRelay(`${randomAlnum(9)}@${h}`, randomAlnum(22));
  if (host) return add(host);
  const used = new Set(client.selfAddrs().map(a => a.split('@')[1]));
  return createOnAnyRelay(client.config.bridgeUrl, RELAY_CANDIDATES.filter(c => !used.has(c)), add);
}

export function joinDialog(client: DcClient, open: (id: string) => void) {
  const input = h('textarea', { rows: '3', placeholder: 'https://i.delta.chat/#…', spellcheck: 'false' });
  dialog(t('join.title'), h('div', {}, h('p', {}, t('join.text')), input), [
    { label: t('cancel') },
    { label: t('connect'), primary: true, onClick: async () => open(await client.joinInvite(input.value)) },
  ]);
  input.focus();
}

export function groupDialog(client: DcClient, open: (id: string) => void) {
  const name = h('input', { type: 'text', maxlength: '100', placeholder: t('group.namePlaceholder') });
  const boxes = [...client.contacts.values()]
    .filter(c => c.publicKey && !c.blocked && !c.hidden)
    .map(c => ({ fp: c.fingerprint, box: h('input', { type: 'checkbox' }), label: client.contactName(c.fingerprint) }));
  const list = h('div', { class: 'members' }, ...boxes.map(b => h('label', { class: 'check' }, b.box, b.label)));
  if (!boxes.length) list.append(h('p', {}, t('group.addContactsFirst')));
  let image: string | undefined;
  const picker = avatarPicker(() => avatar(name.value || t('group.default'), 'new-group', undefined, image), () => image, async v => { image = v; });
  dialog(t('group.title'), h('div', { class: 'new-group' }, picker, field(t('group.name'), name), list), [
    { label: t('cancel') },
    {
      label: t('create'), primary: true, onClick: async () => {
        if (!name.value.trim()) throw new Error(t('group.enterName'));
        open(await client.createGroup(name.value, boxes.filter(b => b.box.checked).map(b => b.fp), image));
      },
    },
  ]);
  name.focus();
}

/** Sends the contact to a chat, or to a contact without one yet, like Delta Chat's "Share contact". */
export function shareContactDialog(client: DcClient, fp: string, open: (id: string) => void) {
  const send = (target: () => Promise<string>) => busyClick(async () => {
    const chatId = await target();
    await client.shareContact(chatId, fp);
    dlg.close();
    open(chatId);
  });
  const { search, input, list } = searchList({
    label: t('chat.search'), class: 'pick',
    rows: () => [
      ...client.sortedChats().filter(c => !c.left && !c.isRequest && c.contact !== fp).map(chat => ({
        name: client.chatTitle(chat), sub: chat.type === 'single' ? client.contacts.get(chat.contact ?? '')?.addr : undefined,
        badge: chatAvatar(client, chat), onclick: send(async () => chat.id),
      })),
      ...client.knownContacts().filter(c => c.fingerprint !== fp && !client.chats.has(`c-${c.fingerprint}`)).map(c => ({
        name: client.contactName(c.fingerprint), sub: c.addr,
        badge: avatar(client.contactName(c.fingerprint), c.addr, undefined, c.avatar), onclick: send(() => client.chatWith(c.fingerprint)),
      })),
    ],
    empty: () => t('contact.shareEmpty'),
  });
  const dlg = dialog(t('contact.shareTitle', { name: client.contactName(fp) }), h('div', { class: 'share' }, search, list), [{ label: t('cancel') }]);
  input.focus();
}

/** Like Delta Chat's "Blocked contacts" in the chat settings. */
export function blockedDialog(client: DcClient) {
  const list = h('ul', { class: 'member-list' });
  const render = () => {
    const blocked = client.blockedContacts();
    list.replaceChildren(...blocked.map(c => h('li', {},
      h('span', {}, h('strong', {}, client.contactName(c.fingerprint)), h('small', {}, c.addr)),
      h('button', {
        type: 'button', onclick: () => dialog(client.contactName(c.fingerprint), h('p', {}, t('contact.unblockAsk')), [
          { label: t('cancel') },
          { label: t('contact.unblock'), primary: true, onClick: async () => { await client.setBlocked(c.fingerprint, false); render(); } },
        ]),
      }, t('contact.unblock')))));
    if (!blocked.length) list.append(h('li', {}, t('contact.blockedEmpty')));
  };
  render();
  dialog(t('contact.blockedTitle'), list, [{ label: t('close'), primary: true }]);
}

export function addMembersDialog(client: DcClient, chat: Chat) {
  const candidates = client.knownContacts().filter(c => !chat.members.includes(c.fingerprint))
    .map(c => ({ c, box: h('input', { type: 'checkbox' }) }));
  const { search, input, list } = searchList({
    label: t('contacts.search'), class: 'pick',
    rows: () => candidates.map(({ c, box }) => ({
      name: client.contactName(c.fingerprint), sub: c.addr, check: box,
      badge: avatar(client.contactName(c.fingerprint), c.addr, undefined, c.avatar),
    })),
    empty: () => t('group.noMoreContacts'),
  });
  dialog(t('group.add'), h('div', { class: 'share' }, candidates.length ? search : null, list), [
    { label: t('cancel') },
    ...candidates.length ? [{
      label: t('group.addConfirm'), primary: true, onClick: async () => {
        for (const { c } of candidates.filter(x => x.box.checked)) await client.addMember(chat.id, c.fingerprint);
      },
    }] : [],
  ]);
  input.focus();
}

export function exportDialog(client: DcClient, done?: () => void) {
  dialog(t('export.title'), h('div', {},
    h('p', {}, t('export.text')),
    h('p', { class: 'warning' }, t('export.warning'))), [
    { label: t('cancel') },
    {
      label: t('export.download'), primary: true, onClick: async () => {
        const { blob, filename } = await client.exportBackup();
        const url = URL.createObjectURL(blob);
        h('a', { href: url, download: filename }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        await client.markSecured();
        done?.();
      },
    },
  ]);
}
