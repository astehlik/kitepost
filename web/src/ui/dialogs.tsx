import { defineComponent, onBeforeUnmount, reactive, ref, type PropType } from 'vue';
import { NoRelayReachable, onFirstWorkingRelay, RELAY_CANDIDATES } from '../dc/autorelay';
import type { DcClient } from '../dc/client';
import { createHandoff, handoffState, HandoffTooLarge } from '../dc/handoff';
import { provideBackup } from '../dc/transfer';
import { instanceOf, transferLink } from '../dc/transfer-link';
import type { Chat } from '../dc/types';
import { t } from '../i18n';
import { ImapClient } from '../net/imap';
import { DEFAULT_RELAY, handoffBase } from './config';
import { dialog, textDialog } from './dom';
import { busyClick, randomAlnum } from './widgets';
import { Avatar, AvatarPicker, chatAvatar } from './components/Avatar';
import { QrCode } from './components/QrCode';
import { CopyButton } from './components/form';
import { field } from './components/form';
import { SearchList, type ListRow } from './components/SearchList';
import { formatDuration } from '../dc/client';

/** A new random address on the first candidate relay that answers through the bridge. */
export function createOnAnyRelay<T>(bridgeUrl: string, hosts: readonly string[], use: (host: string) => Promise<T>) {
  const probe = async (host: string) => { (await ImapClient.connect(bridgeUrl, host, 993, 10_000)).close(); };
  return onFirstWorkingRelay(hosts, probe, use)
    .catch(e => { throw e instanceof NoRelayReachable ? new Error(t('setup.noRelay')) : e; });
}

const inputValue = (ev: Event) => (ev.target as HTMLInputElement).value;
const selectAll = (ev: FocusEvent) => (ev.target as HTMLInputElement).select();

type Handoff = { step: 'preparing' | 'fetched' | 'expired' | 'failed' } | { step: 'uploading'; percent: number }
  | { step: 'shown'; url: string } | { step: 'tooLarge'; size: number; max: number };

/** For Delta Chat apps that add a second device through the relay's iroh relay; `none` without one. */
type SecondDevice = { step: 'none' } | { step: 'done' } | { step: 'offer'; relayUrl: string; failed?: boolean }
  | { step: 'running'; relayUrl: string; stop: AbortController; status: string; qr?: string };

/** A QR code that moves this profile to Delta Chat on a phone; polling stops when it is unmounted. */
export const PhoneSetup = defineComponent({
  props: { client: { type: Object as PropType<DcClient>, required: true } },
  setup(props) {
    const { client } = props;
    const unmounted = new AbortController();
    onBeforeUnmount(() => unmounted.abort());
    const handoff = ref<Handoff>({ step: 'preparing' });
    const second = ref<SecondDevice>({ step: 'none' });

    async function show() {
      handoff.value = { step: 'preparing' };
      try {
        const created = await createHandoff(handoffBase(), client, share => {
          handoff.value = { step: 'uploading', percent: Math.round(share * 100) };
        });
        handoff.value = { step: 'shown', url: created.url };
        while (!unmounted.signal.aborted) {
          await new Promise(r => setTimeout(r, 2000));
          if (unmounted.signal.aborted) return;
          const state = await handoffState(created).catch(() => 'waiting');
          if (state === 'fetched') {
            void client.markSecured();
            handoff.value = { step: 'fetched' };
            return;
          }
          if (state === 'expired') {
            handoff.value = { step: 'expired' };
            return;
          }
        }
      } catch (e) {
        console.warn('handoff failed', e);
        handoff.value = e instanceof HandoffTooLarge ? { step: 'tooLarge', size: e.size, max: e.max } : { step: 'failed' };
      }
    }

    async function startSecond(relayUrl: string) {
      const stop = new AbortController();
      const abort = () => stop.abort();
      unmounted.signal.addEventListener('abort', abort, { once: true });
      const running = reactive({ step: 'running' as const, relayUrl, stop, status: t('phone.preparing'), qr: undefined as string | undefined });
      second.value = running;
      try {
        const { blob } = await client.exportBackup();
        await provideBackup(relayUrl, blob, qr => {
          running.qr = qr;
          running.status = t('phone.waitingPhone');
        }, (sent, total) => { running.status = t('phone.sending', { percent: Math.round((sent / total) * 100) }); }, stop.signal);
        void client.markSecured();
        second.value = { step: 'done' };
      } catch (e) {
        if (stop.signal.aborted) return;
        console.warn('second device transfer failed', e);
        second.value = { step: 'offer', relayUrl, failed: true };
      } finally {
        unmounted.signal.removeEventListener('abort', abort);
      }
    }

    void show();
    void client.irohRelay().then(relayUrl => {
      if (relayUrl && !unmounted.signal.aborted) second.value = { step: 'offer', relayUrl };
    }, () => {});

    function handoffBox() {
      const s = handoff.value;
      const newCode = <button type="button" onClick={() => void show()}>{t('phone.newCode')}</button>;
      const mb = (n: number) => String(Math.ceil(n / 1024 / 1024));
      switch (s.step) {
        case 'preparing': return <p class="hint">{t('phone.preparing')}</p>;
        case 'uploading': return <p class="hint">{t('phone.uploading', { percent: s.percent })}</p>;
        case 'shown': return [
          <QrCode text={s.url} />,
          <p class="hint">{t('phone.waiting')}</p>,
          <p class="hint"><a href={s.url} target="_blank" rel="noopener noreferrer">{t('phone.thisDevice')}</a></p>,
        ];
        case 'fetched': return <p class="ok">{t('phone.fetched')}</p>;
        case 'expired': return [<p>{t('phone.expired')}</p>, newCode];
        case 'tooLarge': return [
          <p class="error">{t('phone.tooLarge', { size: mb(s.size), max: mb(s.max) })}</p>,
          <button type="button" onClick={() => exportDialog(client)}>{t('profile.export')}</button>,
        ];
        case 'failed': return [<p class="error">{t('phone.failed')}</p>, newCode];
      }
    }

    function secondBox() {
      const s = second.value;
      if (s.step === 'none') return null;
      if (s.step === 'done') return <p class="ok">{t('phone.transferred')}</p>;
      if (s.step === 'offer') return [
        s.failed ? <p class="error">{t('phone.transferFailed')}</p> : null,
        <button type="button" class="link" onClick={() => void startSecond(s.relayUrl)}>{t('phone.secondDevice')}</button>,
      ];
      const back = () => { s.stop.abort(); second.value = { step: 'offer', relayUrl: s.relayUrl }; };
      const qr = s.qr;
      return [
        <p>{t('phone.secondDeviceNote')}</p>,
        qr ? [<QrCode text={qr} />, <p><CopyButton label={t('phone.copyCode')} text={() => qr} /></p>] : null,
        <p class="hint">{s.status}</p>,
        <p><button type="button" class="link" onClick={back}>{t('phone.cameraCode')}</button></p>,
      ];
    }

    return () => {
      const step = second.value.step;
      return <div>
        <div hidden={step === 'running' || step === 'done'}>
          <p>{t('phone.text')}</p>
          <div class="phone-setup">{handoffBox()}</div>
        </div>
        <div class="phone-setup second-device" hidden={step === 'none'}>{secondBox()}</div>
      </div>;
    };
  },
});

const TRANSFER_BASE = 'kitepost.transferBase';

/** Offers the profile to another Kitepost, or a patched Delta Chat, through the relay's iroh relay. */
const Transfer = defineComponent({
  props: { client: { type: Object as PropType<DcClient>, required: true } },
  setup(props) {
    const { client } = props;
    const own = new URL('./', location.href).href;
    const base = ref(localStorage.getItem(TRANSFER_BASE) ?? own);
    const code = ref('');
    const status = ref<{ class: 'hint' | 'ok' | 'error'; text: string; retry?: boolean }>({ class: 'hint', text: t('phone.preparing') });
    let stop = new AbortController();
    onBeforeUnmount(() => stop.abort());

    const link = () => {
      try {
        return transferLink(base.value.trim(), code.value);
      } catch {
        return undefined;
      }
    };
    function remember(url: string) {
      if (instanceOf(url) === instanceOf(own)) localStorage.removeItem(TRANSFER_BASE);
      else localStorage.setItem(TRANSFER_BASE, base.value.trim());
    }

    async function start() {
      stop = new AbortController();
      status.value = { class: 'hint', text: t('phone.preparing') };
      try {
        const relayUrl = await client.irohRelay().catch(() => undefined);
        if (!relayUrl) {
          status.value = { class: 'hint', text: t('transfer.unsupported') };
          return;
        }
        const { blob } = await client.exportBackup();
        await provideBackup(relayUrl, blob, c => {
          code.value = c;
          const url = link();
          if (url) remember(url);
          status.value = { class: 'hint', text: t('transfer.waiting') };
        }, (sent, total) => { status.value = { class: 'hint', text: t('phone.sending', { percent: Math.round((sent / total) * 100) }) }; }, stop.signal);
        if (stop.signal.aborted) return;
        void client.markSecured();
        code.value = '';
        status.value = { class: 'ok', text: t('transfer.done') };
      } catch (e) {
        if (stop.signal.aborted) return;
        console.warn('transfer failed', e);
        code.value = '';
        status.value = { class: 'error', text: t('transfer.failed'), retry: true };
      }
    }
    void start();

    return () => {
      const url = code.value ? link() : undefined;
      const s = status.value;
      return <div class="invite transfer">
        <p>{t('transfer.text')}</p>
        <div class="transfer-code" hidden={!code.value}>
          {url ? <QrCode text={url} /> : <div class="qr" hidden />}
          <input type="text" readonly aria-label={t('transfer.link')} value={url ?? ''} hidden={!url} onFocus={selectAll} />
          <div class="row">
            {url ? <CopyButton label={t('transfer.copyLink')} text={() => url} /> : null}
            <CopyButton label={t('transfer.copyCode')} text={() => code.value} />
          </div>
          {field(t('transfer.instance'), <input type="text" inputmode="url" spellcheck="false" value={base.value}
            onInput={(ev: Event) => {
              base.value = inputValue(ev);
              const u = link();
              if (code.value && u) remember(u);
            }} />, t('transfer.instanceHint'))}
          <p class="warning callout" hidden={!url || instanceOf(url) === instanceOf(own)}>{t('transfer.foreign')}</p>
          <p class="error" hidden={!code.value || !!url}>{t('transfer.badBase')}</p>
        </div>
        <p class={s.class}>{s.text}</p>
        {s.retry ? <button type="button" onClick={() => void start()}>{t('phone.newCode')}</button> : null}
      </div>;
    };
  },
});

export function transferDialog(client: DcClient) {
  dialog(t('transfer.title'), () => <Transfer client={client} />, [{ label: t('close'), primary: true }]);
}

export function phoneDialog(client: DcClient) {
  dialog(t('profile.phone'), () => <div class="invite"><PhoneSetup client={client} /></div>, [{ label: t('close'), primary: true }]);
}

export async function showInvite(client: DcClient, chatId?: string) {
  const link = await client.inviteLink(chatId);
  const copied = ref<string>();
  let timer: number | undefined;
  const flash = (text: string) => {
    copied.value = text;
    clearTimeout(timer);
    timer = window.setTimeout(() => { copied.value = undefined; }, 2500);
  };
  const dlg = dialog(t(chatId ? 'invite.groupTitle' : 'invite.myTitle'), () => <div class="invite">
    <p>{t(chatId ? 'invite.groupText' : 'invite.myText')}</p>
    <QrCode text={link} />
    <input type="text" readonly value={link} aria-label={t('invite.link')} onFocus={selectAll} />
  </div>, [
    {
      label: () => copied.value ?? t('invite.copy'), onClick: async () => {
        try {
          await navigator.clipboard.writeText(link);
          flash(t('invite.copied'));
        } catch {
          dlg.querySelector('input')?.select();
          flash(t('invite.copyFailed'));
        }
        return false;
      },
    },
    { label: t('close'), primary: true },
  ]);
  dlg.addEventListener('close', () => clearTimeout(timer));
}

/** Like Delta Chat's "Edit relay", for the password only. */
export function editRelayDialog(client: DcClient, addr: string) {
  const password = ref('');
  const first = addr === client.config.addr;
  dialog(t('relays.editTitle', { addr }), () => <div>
    <p>{t('relays.editText')}</p>
    {field(t('setup.password'), <input type="password" autocomplete="new-password" autofocus value={password.value}
      onInput={(ev: Event) => { password.value = inputValue(ev); }} />)}
    {first ? <p class="hint">{t('relays.editFirst')}</p> : null}
  </div>, [
    { label: t('cancel') },
    { label: t('save'), primary: true, onClick: () => client.changeRelayPassword(addr, password.value) },
  ]);
}

/** Like the setup: a new random address on a chatmail relay, or the login of an existing address. */
export function addRelayDialog(client: DcClient) {
  const form = reactive({ relay: '', existing: false, addr: '', password: '' });
  const bind = (key: 'relay' | 'addr' | 'password') => ({ value: form[key], onInput: (ev: Event) => { form[key] = inputValue(ev); } });
  dialog(t('relays.add'), () => <div>
    <p>{t('relays.addText')}</p>
    <label class="field" hidden={form.existing}>
      <span>{t('setup.relay')}</span>
      <input type="text" spellcheck="false" placeholder={DEFAULT_RELAY || t('setup.relayAutoPlaceholder')} autofocus {...bind('relay')} />
      <small>{DEFAULT_RELAY ? t('setup.relayHint') : t('setup.relayHintAuto')}</small>
    </label>
    <div class="remember">
      <label class="check">
        <input type="checkbox" checked={form.existing} onChange={(ev: Event) => { form.existing = (ev.target as HTMLInputElement).checked; }} />
        {t('relays.existing')}
      </label>
    </div>
    <div class="existing" hidden={!form.existing}>
      {field(t('setup.email'), <input type="text" inputmode="email" spellcheck="false" placeholder="you@example.org" autocomplete="off" {...bind('addr')} />)}
      {field(t('setup.password'), <input type="password" autocomplete="new-password" {...bind('password')} />)}
    </div>
  </div>, [
    { label: t('cancel') },
    {
      label: t('relays.add'), primary: true, onClick: () => form.existing
        ? client.addRelay(form.addr, form.password)
        : addNewRelay(client, form.relay.trim().toLowerCase() || DEFAULT_RELAY),
    },
  ]);
}

function addNewRelay(client: DcClient, host: string) {
  const add = (h: string) => client.addRelay(`${randomAlnum(9)}@${h}`, randomAlnum(22));
  if (host) return add(host);
  const used = new Set(client.selfAddrs().map(a => a.split('@')[1]));
  return createOnAnyRelay(client.config.bridgeUrl, RELAY_CANDIDATES.filter(c => !used.has(c)), add);
}

export function joinDialog(client: DcClient, open: (id: string) => void) {
  const link = ref('');
  dialog(t('join.title'), () => <div>
    <p>{t('join.text')}</p>
    <textarea rows={3} placeholder="https://i.delta.chat/#…" spellcheck="false" autofocus value={link.value}
      onInput={(ev: Event) => { link.value = inputValue(ev); }} />
  </div>, [
    { label: t('cancel') },
    { label: t('connect'), primary: true, onClick: async () => open(await client.joinInvite(link.value)) },
  ]);
}

export function groupDialog(client: DcClient, open: (id: string) => void) {
  const name = ref('');
  const image = ref<string>();
  const chosen = reactive(new Set<string>());
  const contacts = [...client.contacts.values()]
    .filter(c => c.publicKey && !c.blocked && !c.hidden)
    .map(c => ({ fp: c.fingerprint, label: client.contactName(c.fingerprint) }));
  dialog(t('group.title'), () => <div class="new-group">
    <AvatarPicker preview={() => <Avatar name={name.value || t('group.default')} hueKey="new-group" image={image.value} />}
      current={() => image.value} set={async v => { image.value = v; }} />
    {field(t('group.name'), <input type="text" maxlength="100" placeholder={t('group.namePlaceholder')} autofocus value={name.value}
      onInput={(ev: Event) => { name.value = inputValue(ev); }} />)}
    <div class="members">
      {contacts.map(c => <label class="check" key={c.fp}>
        <input type="checkbox" checked={chosen.has(c.fp)}
          onChange={(ev: Event) => { if ((ev.target as HTMLInputElement).checked) chosen.add(c.fp); else chosen.delete(c.fp); }} />
        {c.label}
      </label>)}
      {contacts.length ? null : <p>{t('group.addContactsFirst')}</p>}
    </div>
  </div>, [
    { label: t('cancel') },
    {
      label: t('create'), primary: true, onClick: async () => {
        if (!name.value.trim()) throw new Error(t('group.enterName'));
        open(await client.createGroup(name.value, contacts.filter(c => chosen.has(c.fp)).map(c => c.fp), image.value));
      },
    },
  ]);
}

/** Sends the contact to a chat, or to a contact without one yet, like Delta Chat's "Share contact". */
export function shareContactDialog(client: DcClient, fp: string, open: (id: string) => void) {
  const send = (target: () => Promise<string>) => busyClick(async () => {
    const chatId = await target();
    await client.shareContact(chatId, fp);
    dlg.close();
    open(chatId);
  });
  const rows = (): ListRow[] => [
    ...client.sortedChats().filter(c => !c.left && !c.isRequest && c.contact !== fp).map(chat => ({
      key: chat.id, name: client.chatTitle(chat), sub: chat.type === 'single' ? client.contacts.get(chat.contact ?? '')?.addr : undefined,
      badge: chatAvatar(client, chat), onClick: send(async () => chat.id),
    })),
    ...client.knownContacts().filter(c => c.fingerprint !== fp && !client.chats.has(`c-${c.fingerprint}`)).map(c => {
      const name = client.contactName(c.fingerprint);
      return {
        key: c.fingerprint, name, sub: c.addr,
        badge: <Avatar name={name} hueKey={c.addr} image={c.avatar} />, onClick: send(() => client.chatWith(c.fingerprint)),
      };
    }),
  ];
  const dlg = dialog(t('contact.shareTitle', { name: client.contactName(fp) }), () => <div class="share">
    <SearchList label={t('chat.search')} listClass="pick" rows={rows()} empty={t('contact.shareEmpty')} autofocus />
  </div>, [{ label: t('cancel') }]);
}

/** Like Delta Chat's "Blocked contacts" in the chat settings. */
export function blockedDialog(client: DcClient) {
  const changed = ref(0);
  const unblock = (fp: string) => textDialog(client.contactName(fp), t('contact.unblockAsk'), [
    { label: t('cancel') },
    { label: t('contact.unblock'), primary: true, onClick: async () => { await client.setBlocked(fp, false); changed.value++; } },
  ]);
  dialog(t('contact.blockedTitle'), () => {
    void changed.value;
    const blocked = client.blockedContacts();
    return <ul class="member-list">
      {blocked.map(c => <li key={c.fingerprint}>
        <span><strong>{client.contactName(c.fingerprint)}</strong><small>{c.addr}</small></span>
        <button type="button" onClick={() => unblock(c.fingerprint)}>{t('contact.unblock')}</button>
      </li>)}
      {blocked.length ? null : <li>{t('contact.blockedEmpty')}</li>}
    </ul>;
  }, [{ label: t('close'), primary: true }]);
}

export function addMembersDialog(client: DcClient, chat: Chat) {
  const candidates = client.knownContacts().filter(c => !chat.members.includes(c.fingerprint));
  const chosen = reactive(new Set<string>());
  dialog(t('group.add'), () => <div class="share">
    <SearchList label={t('contacts.search')} listClass="pick" empty={t('group.noMoreContacts')} autofocus hideSearch={!candidates.length}
      rows={candidates.map(c => {
        const name = client.contactName(c.fingerprint);
        return {
          key: c.fingerprint, name, sub: c.addr, badge: <Avatar name={name} hueKey={c.addr} image={c.avatar} />,
          checked: chosen.has(c.fingerprint), onCheck: (on: boolean) => { if (on) chosen.add(c.fingerprint); else chosen.delete(c.fingerprint); },
        };
      })} />
  </div>, [
    { label: t('cancel') },
    ...candidates.length ? [{
      label: t('group.addConfirm'), primary: true, onClick: async () => {
        for (const c of candidates.filter(x => chosen.has(x.fingerprint))) await client.addMember(chat.id, c.fingerprint);
      },
    }] : [],
  ]);
}

export function exportDialog(client: DcClient, done?: () => void) {
  dialog(t('export.title'), () => <div>
    <p>{t('export.text')}</p>
    <p class="warning">{t('export.warning')}</p>
  </div>, [
    { label: t('cancel') },
    {
      label: t('export.download'), primary: true, onClick: async () => {
        const { blob, filename } = await client.exportBackup();
        const url = URL.createObjectURL(blob);
        Object.assign(document.createElement('a'), { href: url, download: filename }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        await client.markSecured();
        done?.();
      },
    },
  ]);
}

/** Like Delta Chat's ephemeral timer dialog; the choices of Delta Chat Desktop. */
export function timerDialog(client: DcClient, chat: Chat) {
  const current = chat.ephemeralTimer ?? 0;
  const choices = [0, 300, 1800, 3600, 86_400, 604_800, 3_024_000, 31_536_000];
  if (!choices.includes(current)) choices.push(current);
  let chosen = current;
  dialog(t('timer.title'), () => <div>
    <p>{t('timer.text')}</p>
    <select aria-label={t('timer.title')} onChange={(ev: Event) => { chosen = Number((ev.target as HTMLSelectElement).value); }}>
      {choices.sort((a, b) => a - b).map(s => <option value={String(s)} selected={s === current}>{s ? formatDuration(s) : t('timer.off')}</option>)}
    </select>
  </div>, [
    { label: t('cancel') },
    { label: t('save'), primary: true, onClick: () => client.setEphemeralTimer(chat.id, chosen) },
  ]);
}

/** What "Saved messages" are, like Delta Chat's explanation. */
export function savedInfo() {
  textDialog(t('chat.saved'), [t('saved.notes'), t('saved.copies'), t('saved.sync')], [{ label: t('close') }]);
}
