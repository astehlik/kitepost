import { ref, type Ref } from 'vue';
import { RELAY_CANDIDATES } from '../dc/autorelay';
import { fileReader, readBackup } from '../dc/backup';
import { DcClient } from '../dc/client';
import { handoffAvailable } from '../dc/handoff';
import { receiveBackup } from '../dc/transfer';
import { parseTransfer, transferRelayHost } from '../dc/transfer-link';
import { t } from '../i18n';
import { Store } from '../store';
import { importKeypair, publicKeyInfo } from '../wasm';
import { startMain } from './app';
import { DEFAULT_BRIDGE, DEFAULT_RELAY, handoffBase, loadRuntimeConfig } from './config';
import { createOnAnyRelay, exportDialog, PhoneSetup } from './dialogs';
import { applyTheme, whileBusy, textDialog } from './dom';
import { WAY_ICONS } from './icons';
import { scanQr } from './scanner';
import { screen } from './screen';
import { busyClick, randomAlnum } from './widgets';
import { QrCode } from './components/QrCode';
import { actionCard, field } from './components/form';

interface Login {
  addr: string;
  password: string;
}

// Credentials from an invite page arrive in the fragment, which never reaches a server.
function takeLoginFromUrl(): Login | undefined {
  const m = /[#&]login=([^&]+)/.exec(location.hash);
  if (!m) return undefined;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const [target, query = ''] = decodeURIComponent(m[1]).replace(/^dclogin:(\/\/)?/i, '').split('?', 2);
    const addr = decodeURIComponent(target.replace(/\/$/, '')).trim().toLowerCase();
    const password = new URLSearchParams(query).get('p') ?? '';
    return /^[^@\s]+@[^@\s]+$/.test(addr) && password ? { addr, password } : undefined;
  } catch {
    return undefined;
  }
}

let pendingLogin: Login | undefined;
let pendingTransfer: string | undefined;

function takeTransferFromUrl(): string | undefined {
  if (!location.hash.includes('transfer=')) return undefined;
  const code = parseTransfer(location.hash);
  history.replaceState(null, '', location.pathname + location.search);
  return code;
}

export async function boot() {
  applyTheme();
  pendingLogin = takeLoginFromUrl();
  pendingTransfer = takeTransferFromUrl();
  await loadRuntimeConfig();
  if (!(await Store.exists())) return renderPassphraseSetup();
  const remembered = await Store.unlockRemembered();
  if (remembered) await openStore(remembered);
  else renderUnlock();
}

async function openStore(store: Store) {
  const client = await DcClient.load(store);
  if (!client) return renderAccountSetup(store);
  startMain(client);
  if (pendingTransfer) {
    pendingTransfer = undefined;
    textDialog(t('transfer.title'), t('transfer.hasProfile'), [{ label: t('ok'), primary: true }]);
  }
}

const inputValue = (ev: Event) => (ev.target as HTMLInputElement).value;
const bind = (r: Ref<string>) => ({ value: r.value, onInput: (ev: Event) => { r.value = inputValue(ev); } });
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Runs a form's job while its submit button is busy and shows what went wrong. */
function formJob() {
  const busy = ref(false);
  const error = ref<string>();
  const submit = (job: () => Promise<unknown>) => async (ev: Event) => {
    ev.preventDefault();
    const button = (ev.currentTarget as HTMLFormElement).querySelector<HTMLButtonElement>('button[type=submit]')!;
    error.value = undefined;
    busy.value = true;
    await whileBusy(button, job).catch(e => { error.value = message(e); });
    busy.value = false;
  };
  const errorLine = () => <p class="error" hidden={!error.value}>{error.value}</p>;
  return { busy, error, submit, errorLine };
}

/**
 * Password managers file a passphrase under a username. Without a username field, KeePassXC
 * misreads the first of two passphrase fields, so both forms get the same fixed one.
 */
const passwordManagerUsername = () => <input type="text" name="username" autocomplete="username" value="Kitepost" readonly
  tabindex="-1" aria-hidden="true" class="visually-hidden" />;

const rememberField = (on: Ref<boolean>) => <div class="remember">
  <label class="check">
    <input type="checkbox" checked={on.value} onChange={(ev: Event) => { on.value = (ev.target as HTMLInputElement).checked; }} />
    {t('remember.label')}
  </label>
  <small class="hint">{t('remember.hint')}</small>
</div>;

function renderUnlock() {
  const pass = ref('');
  const remember = ref(false);
  const form = formJob();
  const forgot = () => textDialog(t('unlock.deleteTitle'), t('unlock.deleteText'), [
    { label: t('cancel') },
    { label: t('delete'), primary: true, onClick: async () => { await Store.destroy(); location.reload(); } },
  ]);
  screen({ title: () => t('unlock.title') }, () => <form class={form.busy.value ? 'busy' : ''} onSubmit={form.submit(async () => {
    const store = await Store.unlock(pass.value);
    if (remember.value) await store.remember();
    await openStore(store);
  })}>
    {passwordManagerUsername()}
    {field(t('passphrase.label'), <input type="password" id="current-password" name="current-password" autocomplete="current-password"
      required autofocus {...bind(pass)} />)}
    {rememberField(remember)}
    {form.errorLine()}
    <button class="primary" type="submit">{t('unlock.button')}</button>
    <button type="button" class="link danger" onClick={forgot}>{t('unlock.forgot')}</button>
  </form>);
}

function renderPassphraseSetup() {
  const pass = ref('');
  const pass2 = ref('');
  const remember = ref(false);
  const form = formJob();
  screen({ title: () => t('welcome.title') }, () => <form class={form.busy.value ? 'busy' : ''} onSubmit={form.submit(async () => {
    if (pass.value !== pass2.value) throw new Error(t('passphrase.mismatch'));
    const store = await Store.create(pass.value);
    if (remember.value) await store.remember();
    renderAccountSetup(store);
  })}>
    <p>{t('welcome.text')}</p>
    {pendingTransfer ? <p class="notice">{t('transfer.welcome')}</p> : null}
    {passwordManagerUsername()}
    {field(t('passphrase.label'), <input type="password" id="new-password" name="new-password" autocomplete="new-password"
      minlength="10" required autofocus {...bind(pass)} />, t('passphrase.hint'))}
    {field(t('passphrase.repeat'), <input type="password" id="confirm-password" name="confirm-password" autocomplete="new-password"
      required {...bind(pass2)} />)}
    {rememberField(remember)}
    {form.errorLine()}
    <button class="primary" type="submit">{t('continue')}</button>
  </form>);
}

type Way = keyof typeof WAY_ICONS;
const WAYS: Way[] = ['new', 'deltaChat', 'otherBrowser', 'login'];

/** The chosen way lives in the URL, so a reload or the browser's back button keeps the step. */
function wayFromUrl(): Way | undefined {
  const m = /^#setup=(\w+)$/.exec(location.hash);
  return m && (WAYS as string[]).includes(m[1]) ? m[1] as Way : undefined;
}

function showWayInUrl(way?: Way) {
  if (wayFromUrl() === way) return;
  history.pushState(null, '', location.pathname + location.search + (way ? `#setup=${way}` : ''));
}

const leaveSetupUrl = () => history.replaceState(null, '', location.pathname + location.search);

let setupStore: Store | undefined;
addEventListener('popstate', () => {
  if (setupStore && document.querySelector('.onboarding')) renderAccountSetup(setupStore);
});

/** First step: the ways to start, each explained, before anything is asked. */
function renderAccountSetup(store: Store) {
  setupStore = store;
  // An invite or transfer link already decides the way.
  if (pendingLogin) return renderWay(store, 'login');
  if (pendingTransfer) return renderWay(store, 'otherBrowser');
  const chosen = wayFromUrl();
  if (chosen) return renderWay(store, chosen);
  screen({ title: () => t('setup.title'), wide: true, focus: '.way-option' }, () => <nav class="ways" aria-label={t('way.legend')}>
    <p class="legend">{t('way.legend')}</p>
    <div class="way-grid">
      {WAYS.map(way => actionCard(WAY_ICONS[way], t(`way.${way}`), t(`way.${way}Short`), () => renderWay(store, way)))}
    </div>
  </nav>);
}

/** The bridge address under "Advanced", with `extra` fields before it. */
function bridgeSettings() {
  const bridge = ref(DEFAULT_BRIDGE);
  return {
    url: () => bridge.value.trim() || DEFAULT_BRIDGE,
    render: (...extra: unknown[]) => <details>
      <summary>{t('setup.advanced')}</summary>
      {extra}
      {field(t('setup.bridge'), <input type="text" spellcheck="false" {...bind(bridge)} />, t('setup.bridgeHint'))}
    </details>,
  };
}

/** Second step: what the chosen way needs. */
function renderWay(store: Store, way: Way) {
  const fromInvite = !!pendingLogin;
  if (!fromInvite) showWayInUrl(way);
  const back = fromInvite ? undefined : () => { showWayInUrl(); renderAccountSetup(store); };
  const content = way === 'new' || way === 'login' ? profileForm(store, way) : importView(store, way);
  screen({
    title: () => t(`way.${way}`), badge: WAY_ICONS[way], back,
    focus: '.card > :is(form, .way) :is(input:not([type=hidden]):not([readonly]), button)',
  }, content);
}

async function finishSetup(client: DcClient) {
  pendingLogin = undefined;
  setupStore = undefined;
  leaveSetupUrl();
  if (await handoffAvailable(handoffBase(), client.config.addr)) renderPhoneSetup(client);
  else await renderConnectPhone(client);
}

function profileForm(store: Store, way: 'new' | 'login') {
  const fromInvite = !!pendingLogin;
  const name = ref('');
  const addr = ref(pendingLogin?.addr ?? '');
  const password = ref(pendingLogin?.password ?? '');
  const relay = ref(DEFAULT_RELAY);
  const status = ref<string>();
  const advanced = bridgeSettings();
  const form = formJob();
  const setup = (params: { addr: string; password: string }) =>
    DcClient.setup(store, { ...params, displayName: name.value, bridgeUrl: advanced.url() });
  const createOn = (host: string) => {
    status.value = t('setup.creatingOn', { host });
    return setup({ addr: `${randomAlnum(9)}@${host}`, password: randomAlnum(22) });
  };
  const createAutomatically = () => {
    status.value = t('setup.searchingRelay');
    return createOnAnyRelay(advanced.url(), RELAY_CANDIDATES, createOn);
  };
  const submit = form.submit(async () => {
    try {
      const host = relay.value.trim().toLowerCase();
      const client = way === 'login' ? await setup({ addr: addr.value, password: password.value })
        : host ? await createOn(host) : await createAutomatically();
      await finishSetup(client);
    } finally {
      status.value = undefined;
    }
  });

  return () => {
    const nameField = field(t('setup.displayName'), <input type="text" maxlength="100" placeholder={t('setup.yourName')} {...bind(name)} />);
    const relayField = <label class="field">
      <span>{t('setup.relay')}</span>
      <input type="text" required={!!DEFAULT_RELAY} spellcheck="false" placeholder={DEFAULT_RELAY ? '' : t('setup.relayAutoPlaceholder')} {...bind(relay)} />
      <small>
        {DEFAULT_RELAY ? t('setup.relayHint') : t('setup.relayHintAuto')}{' '}
        <a href="https://chatmail.at/relays" target="_blank" rel="noopener noreferrer">{t('setup.relayList')}</a>
      </small>
    </label>;
    return <form class={form.busy.value ? 'busy' : ''} onSubmit={submit}>
      {way === 'new' ? <p>{t('setup.newText')}</p> : fromInvite ? null : <p>{t('setup.existingHint')}</p>}
      {way === 'login'
        ? [
          field(t('setup.email'), <input type="text" inputmode="email" spellcheck="false" placeholder="you@example.org" autocomplete="username"
            required {...bind(addr)} />),
          field(t('setup.password'), <input type="password" autocomplete="current-password" required {...bind(password)} />),
          nameField,
        ]
        : [nameField, DEFAULT_RELAY ? relayField : <p class="hint">{t('setup.relayAuto')}</p>]}
      {advanced.render(way === 'new' && !DEFAULT_RELAY ? relayField : null)}
      <p class="hint" hidden={!status.value}>{status.value}</p>
      {form.errorLine()}
      <button class="primary" type="submit">{t(way === 'new' ? 'setup.create' : 'setup.login')}</button>
    </form>;
  };
}

function importView(store: Store, way: 'deltaChat' | 'otherBrowser') {
  const advanced = bridgeSettings();
  const status = ref<string>();
  const error = ref<string>();
  const busy = ref(false);
  const code = ref('');
  const backup = ref<HTMLInputElement>();
  const takeButton = ref<HTMLButtonElement>();
  const importButton = ref<HTMLButtonElement>();

  const importFrom = async (blob: Blob) => {
    const profile = await readBackup(fileReader(blob), blob.size, importKeypair, publicKeyInfo, text => { status.value = text; });
    status.value = t('import.signingIn', { addr: profile.addr });
    return DcClient.importBackup(store, profile, advanced.url()).catch(e => {
      throw new Error(t('import.loginFailed', { host: profile.host, error: message(e) }));
    });
  };
  const receiveFrom = async (transfer: string) => {
    let client: DcClient | undefined;
    let received = false;
    status.value = t(way === 'deltaChat' ? 'import.connecting' : 'transfer.connecting');
    try {
      await receiveBackup(transfer, (got, total) => {
        received = true;
        status.value = t('import.receiving', { percent: total ? Math.min(100, Math.round((got / total) * 100)) : 0 });
      }, async blob => { client = await importFrom(blob); });
    } catch (e) {
      if (received) throw e;
      console.warn('transfer failed', e);
      throw new Error(t('transfer.unreachable', { host: transferRelayHost(transfer) ?? '?' }));
    }
    return client;
  };
  const run = async (button: HTMLButtonElement, job: () => Promise<DcClient | undefined>) => {
    error.value = undefined;
    status.value = '';
    busy.value = true;
    try {
      const client = await whileBusy(button, job);
      if (client) {
        pendingTransfer = undefined;
        setupStore = undefined;
        leaveSetupUrl();
        startMain(client);
      }
    } catch (e) {
      error.value = message(e);
    } finally {
      status.value = undefined;
      busy.value = false;
    }
  };
  const scan = (ev: MouseEvent) => run(ev.currentTarget as HTMLButtonElement, async () => {
    const qr = way === 'deltaChat'
      ? await scanQr(t('import.scanTitle'), t('import.scanHint'), text => !!parseTransfer(text))
      : await scanQr(t('transfer.scanTitle'), t('transfer.scanHint'), text => !!parseTransfer(text));
    return qr ? receiveFrom(parseTransfer(qr)!) : undefined;
  });
  const onFile = () => {
    const file = backup.value!.files?.[0];
    backup.value!.value = '';
    if (file) void run(importButton.value!, () => importFrom(file));
  };
  const take = () => run(takeButton.value!, async () => {
    const parsed = parseTransfer(code.value);
    if (!parsed) throw new Error(t('transfer.invalid'));
    return receiveFrom(parsed);
  });
  if (way === 'otherBrowser' && pendingTransfer) {
    code.value = pendingTransfer;
    pendingTransfer = undefined;
    setTimeout(() => void take());
  }

  return () => {
    const steps = <ol class="steps"><li>{t(`way.${way}Export`)}</li><li>{t('way.transfer')}</li><li>{t('way.importHere')}</li></ol>;
    const oneKey = <p class="hint">{t('way.oneKey')}</p>;
    const statusBox = <div class="import-status">
      <p class="hint" hidden={status.value === undefined}>{status.value}</p>
      <p class="error" hidden={!error.value}>{error.value}</p>
    </div>;
    const importButtonEl = <button type="button" class={way === 'deltaChat' ? 'primary' : ''} ref={importButton} onClick={() => backup.value!.click()}>{t('import.file')}</button>;
    const scanButton = <button type="button" onClick={scan}>{t(way === 'deltaChat' ? 'import.scan' : 'transfer.scan')}</button>;
    const fileInput = <input type="file" accept=".tar,application/x-tar" hidden ref={backup} onChange={onFile} />;
    const cls = busy.value ? 'way busy' : 'way';
    if (way === 'deltaChat') {
      return <div class={cls}>
        <p>{t('way.deltaChatText')}</p>
        {steps}
        {oneKey}
        <div class="import">
          {statusBox}
          <div class="row">{importButtonEl}{scanButton}</div>
          <small class="hint">{t('import.scanNote')}</small>
          {fileInput}
        </div>
        {advanced.render()}
      </div>;
    }
    return <div class={cls}>
      <p>{t('way.otherBrowserText')}</p>
      <div class="import">
        {field(t('transfer.pasteLabel'), <input type="text" spellcheck="false" autocomplete="off" placeholder="https://…/#transfer=…" {...bind(code)}
          onKeydown={(ev: KeyboardEvent) => { if (ev.key === 'Enter') void take(); }} />)}
        {statusBox}
        <div class="row">
          <button type="button" class="primary" ref={takeButton} onClick={() => void take()}>{t('transfer.take')}</button>
          {scanButton}
        </div>
      </div>
      {oneKey}
      <details class="fallback">
        <summary>{t('transfer.orFile')}</summary>
        {steps}
        <div class="row">{importButtonEl}</div>
        {fileInput}
      </details>
      {advanced.render()}
    </div>;
  };
}

async function renderConnectPhone(client: DcClient) {
  const link = await client.inviteLink();
  const done = () => {
    client.removeEventListener('change', onChange);
    startMain(client);
  };
  // The handshake runs over IMAP, so the client must already be online while the code is shown.
  const onChange = (ev: Event) => { if ((ev as CustomEvent<string>).detail === 'chats' && client.chats.size) done(); };
  client.addEventListener('change', onChange);
  client.start();
  screen({ title: () => t('connect.title') }, () => [
    <p>{t('connect.text')}</p>,
    <QrCode text={link} />,
    <input type="text" readonly value={link} aria-label={t('invite.link')} onFocus={(ev: FocusEvent) => (ev.target as HTMLInputElement).select()} />,
    <p><small>{t('connect.noApp')}</small></p>,
    <button class="primary" onClick={done}>{t('continue')}</button>,
  ]);
}

function renderPhoneSetup(client: DcClient) {
  screen({ title: () => t('phone.title') }, () => [
    <PhoneSetup client={client} />,
    <button class="primary" onClick={() => client.config.secured ? startMain(client) : renderBackupReminder(client)}>{t('continue')}</button>,
    <p><button type="button" class="link" onClick={busyClick(() => renderConnectPhone(client))}>{t('phone.otherProfile')}</button></p>,
  ]);
}

/** Offered after setup without a phone: the profile only lives in this browser. */
function renderBackupReminder(client: DcClient) {
  screen({ title: () => t('backup.title') }, () => [
    <p>{t('backup.text')}</p>,
    <button class="primary" onClick={() => exportDialog(client, () => startMain(client))}>{t('profile.export')}</button>,
    <p><button type="button" class="link" onClick={() => startMain(client)}>{t('backup.later')}</button></p>,
  ]);
}
