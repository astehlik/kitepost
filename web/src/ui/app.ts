import { RELAY_CANDIDATES } from '../dc/autorelay';
import { fileReader, readBackup } from '../dc/backup';
import { canDeleteForAll, canResend, DcClient, formatDuration, pinnable, savable } from '../dc/client';
import { handoffAvailable } from '../dc/handoff';
import { receiveBackup } from '../dc/transfer';
import { parseTransfer, transferRelayHost } from '../dc/transfer-link';
import { byChatOrder, type Chat, type Message } from '../dc/types';
import { t } from '../i18n';
import { avatarDataUrl } from '../dc/avatar';
import type { VcardContact } from '../dc/vcard';
import { Store } from '../store';
import { importKeypair, publicKeyInfo, qrSvg } from '../wasm';
import { applyTheme, clear, dialog, formatDateTime, h, trustedSvg, whileBusy } from './dom';
import { popover } from './emoji';
import { scanQr } from './scanner';
import { mountChatPane, type ChatPaneApi } from './chat/ChatPane';
import { mountSidebar } from './sidebar/Sidebar';
import type { Component } from 'vue';
import { ContactView } from './views/Contact';
import { GroupView } from './views/Group';
import { NewChatView } from './views/NewChat';
import { mountView, type ViewApi } from './views/parts';
import { SettingsView } from './views/Settings';
import type { ChatHost, MsgAction } from './chat/host';
import { ICONS, WAY_ICONS } from './icons';
import { checkForUpdate } from './update';
import { DEFAULT_BRIDGE, DEFAULT_RELAY, canHandoff, handoffBase, loadRuntimeConfig, setCanHandoff } from './config';
import { INLINE_IMAGE_TYPES, askNotifications, attachmentKind, attachmentSummary, avatar, avatarImage, busyClick, chatAvatar, chatAvatarKey, chatImage, confirmLink, errorBox, errorDialog, field, icon, languageSelect, lightbox, listenForItemMenu, mediaFiles, notificationState, notifyLater, openReactions, passwordManagerUsername, playableVideo, randomAlnum, rememberField, root, setNotifyLater, showError, showMenu, vcardOf } from './widgets';
import { createOnAnyRelay, exportDialog, phoneDialog, phoneSetup, showInvite } from './dialogs';

async function openStore(store: Store) {
  const client = await DcClient.load(store);
  if (!client) return renderAccountSetup(store);
  startMain(client);
  if (pendingTransfer) {
    pendingTransfer = undefined;
    dialog(t('transfer.title'), h('p', {}, t('transfer.hasProfile')), [{ label: t('ok'), primary: true }]);
  }
}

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

/** An onboarding card; `rerender` redraws it after the language changed. */
function screen(title: string, rerender: () => void, ...content: Node[]) {
  clear(root());
  root().append(h('main', { class: 'onboarding' },
    h('div', { class: 'card' }, h('img', { class: 'card-logo', src: './icon.svg', alt: '' }), h('h1', {}, title), ...content,
      h('div', { class: 'card-footer' }, languageSelect(rerender)))));
}

function renderUnlock() {
  const pass = h('input', { type: 'password', id: 'current-password', name: 'current-password', autocomplete: 'current-password', required: true });
  const remember = rememberField();
  const err = errorBox();
  const submit = h('button', { class: 'primary', type: 'submit' }, t('unlock.button'));
  const form = h('form', {
    onsubmit: async (ev: Event) => {
      ev.preventDefault();
      form.classList.add('busy');
      await whileBusy(submit, async () => {
        const store = await Store.unlock(pass.value);
        if (remember.box.checked) await store.remember();
        await openStore(store);
      }).catch(e => showError(err, e));
      form.classList.remove('busy');
    },
  },
  passwordManagerUsername(),
  field(t('passphrase.label'), pass),
  remember.el,
  err,
  submit,
  h('button', {
    type: 'button', class: 'link danger',
    onclick: () => dialog(t('unlock.deleteTitle'), h('p', {}, t('unlock.deleteText')), [
      { label: t('cancel') },
      { label: t('delete'), primary: true, onClick: async () => { await Store.destroy(); location.reload(); } },
    ]),
  }, t('unlock.forgot')));
  screen(t('unlock.title'), renderUnlock, form);
  pass.focus();
}

function renderPassphraseSetup() {
  const pass = h('input', { type: 'password', id: 'new-password', name: 'new-password', autocomplete: 'new-password', minlength: '10', required: true });
  const pass2 = h('input', { type: 'password', id: 'confirm-password', name: 'confirm-password', autocomplete: 'new-password', required: true });
  const remember = rememberField();
  const err = errorBox();
  const submit = h('button', { class: 'primary', type: 'submit' }, t('continue'));
  const form = h('form', {
    onsubmit: async (ev: Event) => {
      ev.preventDefault();
      if (pass.value !== pass2.value) return showError(err, t('passphrase.mismatch'));
      form.classList.add('busy');
      await whileBusy(submit, async () => {
        const store = await Store.create(pass.value);
        if (remember.box.checked) await store.remember();
        renderAccountSetup(store);
      }).catch(e => showError(err, e));
      form.classList.remove('busy');
    },
  },
  h('p', {}, t('welcome.text')),
  pendingTransfer ? h('p', { class: 'notice' }, t('transfer.welcome')) : null,
  passwordManagerUsername(),
  field(t('passphrase.label'), pass, t('passphrase.hint')),
  field(t('passphrase.repeat'), pass2),
  remember.el,
  err,
  submit);
  screen(t('welcome.title'), renderPassphraseSetup, form);
  pass.focus();
}

type Way = 'new' | 'deltaChat' | 'otherBrowser' | 'login';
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
const wayBadge = (way: Way) => h('span', { class: 'way-icon' }, icon(WAY_ICONS[way]));

/** A large button with an icon and a short explanation, as on the setup page. */
function actionCard(iconPath: string, title: string, text: string, onclick: () => void) {
  return h('button', { type: 'button', class: 'way-option', onclick },
    h('span', { class: 'way-icon' }, icon(iconPath)),
    h('span', { class: 'way-text' }, h('strong', {}, title), h('small', {}, text)),
    icon('m9 6 6 6-6 6'));
}

/** First step: the ways to start, each explained, before anything is asked. */
function renderAccountSetup(store: Store) {
  // An invite or transfer link already decides the way.
  setupStore = store;
  if (pendingLogin) return renderWay(store, 'login');
  if (pendingTransfer) return renderWay(store, 'otherBrowser');
  const chosen = wayFromUrl();
  if (chosen) return renderWay(store, chosen);
  const options = WAYS.map(way => actionCard(WAY_ICONS[way], t(`way.${way}`), t(`way.${way}Short`), () => renderWay(store, way)));
  screen(t('setup.title'), () => renderAccountSetup(store),
    h('nav', { class: 'ways', 'aria-label': t('way.legend') }, h('p', { class: 'legend' }, t('way.legend')), h('div', { class: 'way-grid' }, ...options)));
  root().querySelector('.card')!.classList.add('wide');
  (options[0] as HTMLButtonElement).focus();
}

function bridgeSettings(...extra: Node[]) {
  const input = h('input', { type: 'text', value: DEFAULT_BRIDGE, spellcheck: 'false' });
  const el = h('details', {}, h('summary', {}, t('setup.advanced')), ...extra, field(t('setup.bridge'), input, t('setup.bridgeHint')));
  return { el, url: () => input.value.trim() || DEFAULT_BRIDGE };
}

/** Second step: what the chosen way needs. */
function renderWay(store: Store, way: Way) {
  const fromInvite = !!pendingLogin;
  const back = fromInvite ? null : h('button', { type: 'button', class: 'link way-back', onclick: () => { showWayInUrl(); renderAccountSetup(store); } }, t('setup.back'));
  if (!fromInvite) showWayInUrl(way);
  const content = way === 'new' || way === 'login' ? profileForm(store, way) : importView(store, way);
  screen(t(`way.${way}`), () => renderWay(store, way), content);
  root().querySelector('.card-logo')!.replaceWith(wayBadge(way));
  if (back) root().querySelector('.card')!.prepend(back);
  content.querySelector<HTMLElement>('input:not([type=hidden]):not([readonly]), button')?.focus();
}

const finishSetup = async (client: DcClient) => {
  pendingLogin = undefined;
  setupStore = undefined;
  leaveSetupUrl();
  if (await handoffAvailable(handoffBase(), client.config.addr)) renderPhoneSetup(client);
  else await renderConnectPhone(client);
};

function profileForm(store: Store, way: 'new' | 'login') {
  const name = h('input', { type: 'text', maxlength: '100', placeholder: t('setup.yourName') });
  const addr = h('input', { type: 'text', inputmode: 'email', spellcheck: 'false', placeholder: 'you@example.org', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const relay = h('input', { type: 'text', value: DEFAULT_RELAY, required: !!DEFAULT_RELAY, spellcheck: 'false', placeholder: DEFAULT_RELAY ? '' : t('setup.relayAutoPlaceholder') });
  const relayList = h('a', { href: 'https://chatmail.at/relays', target: '_blank', rel: 'noopener noreferrer' }, t('setup.relayList'));
  const relayField = h('label', { class: 'field' }, h('span', {}, t('setup.relay')), relay,
    h('small', {}, DEFAULT_RELAY ? t('setup.relayHint') : t('setup.relayHintAuto'), ' ', relayList));
  const fromInvite = !!pendingLogin;
  if (pendingLogin) {
    addr.value = pendingLogin.addr;
    password.value = pendingLogin.password;
  }
  const advanced = bridgeSettings(...(way === 'new' && !DEFAULT_RELAY ? [relayField] : []));
  const status = h('p', { class: 'hint', hidden: true });
  const say = (text: string) => { status.textContent = text; status.hidden = false; };
  const err = errorBox();
  const submit = h('button', { class: 'primary', type: 'submit' }, t(way === 'new' ? 'setup.create' : 'setup.login'));
  const setup = (params: { addr: string; password: string }) =>
    DcClient.setup(store, { ...params, displayName: name.value, bridgeUrl: advanced.url() });
  const createOn = (host: string) => {
    say(t('setup.creatingOn', { host }));
    return setup({ addr: `${randomAlnum(9)}@${host}`, password: randomAlnum(22) });
  };
  const createAutomatically = () => {
    say(t('setup.searchingRelay'));
    return createOnAnyRelay(advanced.url(), RELAY_CANDIDATES, createOn);
  };
  const form = h('form', {
    onsubmit: async (ev: Event) => {
      ev.preventDefault();
      err.hidden = true;
      form.classList.add('busy');
      await whileBusy(submit, async () => {
        const host = relay.value.trim().toLowerCase();
        const client = way === 'login' ? await setup({ addr: addr.value, password: password.value })
          : host ? await createOn(host) : await createAutomatically();
        await finishSetup(client);
      }).catch(e => showError(err, e));
      status.hidden = true;
      form.classList.remove('busy');
    },
  },
  way === 'new' ? h('p', {}, t('setup.newText')) : fromInvite ? null : h('p', {}, t('setup.existingHint')),
  ...(way === 'login' ? [field(t('setup.email'), addr), field(t('setup.password'), password), field(t('setup.displayName'), name)]
    : [field(t('setup.displayName'), name), DEFAULT_RELAY ? relayField : h('p', { class: 'hint' }, t('setup.relayAuto'))]),
  advanced.el,
  status,
  err,
  submit);
  return form;
}

function importView(store: Store, way: 'deltaChat' | 'otherBrowser') {
  const advanced = bridgeSettings();
  const backup = h('input', { type: 'file', accept: '.tar,application/x-tar', hidden: true });
  const importStatus = h('p', { class: 'hint', hidden: true });
  const importErr = errorBox();
  const say = (text: string) => { importStatus.textContent = text; };
  const importFrom = async (blob: Blob) => {
    const profile = await readBackup(fileReader(blob), blob.size, importKeypair, publicKeyInfo, say);
    say(t('import.signingIn', { addr: profile.addr }));
    return DcClient.importBackup(store, profile, advanced.url()).catch(e => {
      throw new Error(t('import.loginFailed', { host: profile.host, error: e instanceof Error ? e.message : String(e) }));
    });
  };
  const receiveFrom = async (code: string) => {
    let client: DcClient | undefined;
    let received = false;
    say(t(way === 'deltaChat' ? 'import.connecting' : 'transfer.connecting'));
    try {
      await receiveBackup(code, (got, total) => {
        received = true;
        say(t('import.receiving', { percent: total ? Math.min(100, Math.round((got / total) * 100)) : 0 }));
      }, async blob => { client = await importFrom(blob); });
    } catch (e) {
      if (received) throw e;
      console.warn('transfer failed', e);
      throw new Error(t('transfer.unreachable', { host: transferRelayHost(code) ?? '?' }));
    }
    return client;
  };
  let view: HTMLElement;
  const busy = async (button: HTMLButtonElement, job: () => Promise<DcClient | undefined>) => {
    importErr.hidden = true;
    importStatus.hidden = false;
    view.classList.add('busy');
    try {
      const client = await whileBusy(button, job);
      if (client) {
        pendingTransfer = undefined;
        setupStore = undefined;
        leaveSetupUrl();
        startMain(client);
      } else importStatus.hidden = true;
    } catch (e) {
      importStatus.hidden = true;
      showError(importErr, e);
    } finally {
      view.classList.remove('busy');
    }
  };
  const importButton = h('button', { type: 'button', class: way === 'deltaChat' ? 'primary' : '', onclick: () => backup.click() }, t('import.file'));
  const scanButton = h('button', {
    type: 'button',
    onclick: () => busy(scanButton, async () => {
      const qr = way === 'deltaChat'
        ? await scanQr(t('import.scanTitle'), t('import.scanHint'), text => !!parseTransfer(text))
        : await scanQr(t('transfer.scanTitle'), t('transfer.scanHint'), text => !!parseTransfer(text));
      return qr ? receiveFrom(parseTransfer(qr)!) : undefined;
    }),
  }, t(way === 'deltaChat' ? 'import.scan' : 'transfer.scan'));
  backup.addEventListener('change', () => {
    const file = backup.files?.[0];
    backup.value = '';
    if (file) void busy(importButton, () => importFrom(file));
  });
  const steps = h('ol', { class: 'steps' },
    h('li', {}, t(`way.${way}Export`)), h('li', {}, t('way.transfer')), h('li', {}, t('way.importHere')));
  const oneKey = h('p', { class: 'hint' }, t('way.oneKey'));
  const status = h('div', { class: 'import-status' }, importStatus, importErr);

  if (way === 'deltaChat') {
    return view = h('div', { class: 'way' }, h('p', {}, t('way.deltaChatText')), steps, oneKey,
      h('div', { class: 'import' }, status, h('div', { class: 'row' }, importButton, scanButton),
        h('small', { class: 'hint' }, t('import.scanNote')), backup), advanced.el);
  }

  const code = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'https://…/#transfer=…' });
  const takeButton = h('button', { type: 'button', class: 'primary' }, t('transfer.take'));
  const take = () => busy(takeButton, async () => {
    const parsed = parseTransfer(code.value);
    if (!parsed) throw new Error(t('transfer.invalid'));
    return receiveFrom(parsed);
  });
  takeButton.addEventListener('click', () => void take());
  code.addEventListener('keydown', ev => { if (ev.key === 'Enter') void take(); });
  view = h('div', { class: 'way' }, h('p', {}, t('way.otherBrowserText')),
    h('div', { class: 'import' }, field(t('transfer.pasteLabel'), code), status, h('div', { class: 'row' }, takeButton, scanButton)),
    oneKey,
    h('details', { class: 'fallback' }, h('summary', {}, t('transfer.orFile')), steps, h('div', { class: 'row' }, importButton), backup),
    advanced.el);
  if (pendingTransfer) {
    code.value = pendingTransfer;
    pendingTransfer = undefined;
    setTimeout(() => void take());
  }
  return view;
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
  const render = () => screen(t('connect.title'), render,
    h('p', {}, t('connect.text')),
    h('div', { class: 'qr' }, trustedSvg(qrSvg(link))),
    h('input', { type: 'text', readonly: true, value: link, 'aria-label': t('invite.link'), onfocus: (e: Event) => (e.target as HTMLInputElement).select() }),
    h('p', {}, h('small', {}, t('connect.noApp'))),
    h('button', { class: 'primary', onclick: done }, t('continue')));
  render();
}

function renderPhoneSetup(client: DcClient) {
  const polling = new AbortController();
  const setup = phoneSetup(client, polling.signal);
  const leave = (next: () => unknown) => () => { polling.abort(); void next(); };
  const render = () => screen(t('phone.title'), render,
    setup,
    h('button', { class: 'primary', onclick: leave(() => client.config.secured ? startMain(client) : renderBackupReminder(client)) }, t('continue')),
    h('p', {}, h('button', { type: 'button', class: 'link', onclick: busyClick(() => { polling.abort(); return renderConnectPhone(client); }) }, t('phone.otherProfile'))));
  render();
}

/** Offered after setup without a phone: the profile only lives in this browser. */
function renderBackupReminder(client: DcClient) {
  const render = () => screen(t('backup.title'), render,
    h('p', {}, t('backup.text')),
    h('button', { class: 'primary', onclick: () => exportDialog(client, () => startMain(client)) }, t('profile.export')),
    h('p', {}, h('button', { type: 'button', class: 'link', onclick: () => startMain(client) }, t('backup.later'))));
  render();
}

// Listeners of the previous main view, removed when it is rebuilt, e.g. after a language change.
let mainListeners: AbortController | undefined;

function startMain(client: DcClient, initialChat?: string, initialSettings = false) {
  mainListeners?.abort();
  mainListeners = new AbortController();
  const { signal } = mainListeners;
  let current = initialChat;
  // A contact's profile returns to the chat or list it was opened from.
  type GroupView = { group: string };
  let view: 'settings' | 'newChat' | { contact: string; from?: string | GroupView } | GroupView | undefined = initialSettings ? 'settings' : undefined;
  let shown: { key: string; view: ViewApi } | undefined;
  let chatPane: ChatPaneApi | undefined;
  // Like core's send_edit_request(): own text messages only.
  const canEdit = (chat: Chat, m: Message) => m.from === 'self' && !m.info && !!m.text && m.id.includes('@') && !chat.left;

  const pane = h('section', { class: 'pane' });
  const droppable = (ev: DragEvent) => {
    const chat = current ? client.chats.get(current) : undefined;
    return !!ev.dataTransfer?.types.includes('Files') && !!chatPane && chatPane.chatId === chat?.id && !chat.isRequest && !chat.left;
  };
  pane.addEventListener('dragover', ev => {
    if (!droppable(ev)) return;
    ev.preventDefault();
    pane.classList.add('dropping');
  });
  pane.addEventListener('dragleave', ev => { if (!pane.contains(ev.relatedTarget as Node | null)) pane.classList.remove('dropping'); });
  pane.addEventListener('drop', ev => {
    pane.classList.remove('dropping');
    if (!droppable(ev)) return;
    ev.preventDefault();
    chatPane?.attach([...ev.dataTransfer?.files ?? []]);
  });
  const sidebarEl = h('aside', { class: 'sidebar' });
  clear(root());
  root().append(h('div', { class: 'layout' }, sidebarEl, pane));
  const sidebar = mountSidebar(sidebarEl, {
    client,
    current: () => current,
    canHandoff: () => canHandoff,
    notifyAsk: () => notificationState() === 'default' && !notifyLater(),
    open: chatId => open(chatId),
    openSettings: () => { view = 'settings'; current = undefined; renderAll(); },
    newChat: () => { view = 'newChat'; current = undefined; renderAll(); },
    showInvite: () => showInvite(client),
    askNotifications,
    notifyLater: setNotifyLater,
    phoneDialog: () => phoneDialog(client),
    exportDialog: () => exportDialog(client),
    selfAvatar: name => avatar(name, client.config.addr, undefined, client.config.avatar),
    chatAvatar: chat => chatAvatar(client, chat),
    attachmentSummary,
    listenForChatMenu: list => listenForChatMenu(list),
    errorDialog,
  });
  window.addEventListener('notify-permission', () => sidebar.refresh(), { signal });
  signal.addEventListener('abort', () => sidebar.unmount());

  const authorName = (from: string) => from === 'self' ? t('me') : client.contactName(from);

  function deleteDialog(chat: Chat, msgs: Message[]) {
    const remove = (forAll: boolean) => async () => {
      await client.deleteMessages(chat.id, msgs.map(m => m.id), forAll);
      chatPane?.clearSelection();
    };
    const self = chat.type === 'self';
    const forAll = canDeleteForAll(chat, msgs);
    const title = msgs.length > 1 ? t('chat.deleteMessagesTitle', { n: msgs.length }) : t('chat.deleteMessageTitle');
    dialog(title, h('p', {}, t(self ? 'chat.deleteMessageTextSelf' : forAll ? 'chat.deleteMessageTextOwn' : 'chat.deleteMessageText')), [
      { label: t('cancel') },
      { label: t(self ? 'chat.delete' : 'chat.deleteForMe'), primary: !forAll, onClick: remove(false) },
      ...forAll ? [{ label: t('chat.deleteForAll'), primary: true, onClick: remove(true) }] : [],
    ]);
  }

  /** Like core's MsgId::get_info(), as far as Kitepost keeps the data. */
  function infoDialog(m: Message) {
    const rows: [string, Node | string][] = [[t('info.sent'), `${formatDateTime(m.timestamp)} · ${authorName(m.from)}`]];
    if (m.from !== 'self' && m.addedAt) rows.push([t('info.received'), formatDateTime(m.addedAt)]);
    const readBy = Object.entries(m.readBy ?? {});
    if (readBy.length) {
      rows.push([t('info.readBy'), h('ul', {}, ...readBy.map(([fp, ts]) => h('li', {}, `${client.contactName(fp)} · ${formatDateTime(ts)}`)))]);
    }
    rows.push([t('info.state'), t(`state.${m.state}`) + (m.edited ? ` · ${t('chat.edited')}` : '')]);
    rows.push([t('info.encryption'), t('info.e2ee')]);
    const reactions = Object.entries(m.reactions);
    if (reactions.length) rows.push([t('info.reactions'), h('ul', {}, ...reactions.map(([from, r]) => h('li', {}, `${r} ${authorName(from)}`)))]);
    for (const a of m.attachments) {
      rows.push([t('info.attachment'), `${a.filename} · ${a.mime} · ${Math.ceil((a.size ?? a.data_b64.length * 3 / 4) / 1024)} KB`]);
    }
    if (m.error) rows.push([t('info.error'), m.error]);
    if (m.id.includes('@')) rows.push([t('info.messageId'), h('span', { class: 'message-id' }, m.id)]);
    dialog(t('chat.messageInfo'), h('dl', { class: 'info-list' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])), [{ label: t('close') }]);
  }

  function originChat(m: Message): Chat | undefined {
    const orig = client.originalOf(m);
    return orig && client.chats.get(orig.chatId);
  }

  function showOriginal(m: Message) {
    const orig = client.originalOf(m);
    if (!orig) return;
    open(orig.chatId);
    chatPane?.jumpTo(orig.id);
  }

  function showSaved(m: Message) {
    const copy = client.savedCopy(m);
    if (!copy) return;
    open(copy.chatId);
    chatPane?.jumpTo(copy.id);
  }

  /** Who reacted, like WhatsApp's overlay on a tap on the reactions; the own one can be removed there. */
  function openReactedBy(anchor: HTMLElement, m: Message, remove?: () => Promise<unknown>) {
    const entries = Object.entries(m.reactions).sort(([a], [b]) => Number(b === 'self') - Number(a === 'self'));
    const box = h('ul', { class: 'reacted-by', 'aria-label': t('info.reactions') }, ...entries.map(([from, r]) => h('li', {},
      h('span', { class: 'emoji' }, r),
      h('span', { class: 'name' }, authorName(from)),
      from === 'self' && remove ? h('button', { type: 'button', class: 'link', onclick: busyClick(async () => { await remove(); close(); }) }, t('reactions.remove')) : null)));
    const close = popover(anchor, box);
  }

  /** Android's message actions: all for one message, those that make sense for several. */
  function messageActions(chat: Chat, msgs: Message[]): MsgAction[] {
    const one = msgs.length === 1 ? msgs[0] : undefined;
    const canReact = one && !one.info && !chat.left && !chat.isRequest && one.id.includes('@');
    const done = <T>(f: () => T) => () => { chatPane?.clearSelection(); return f(); };
    const text = copyText(msgs);
    const actions: (MsgAction | false | undefined)[] = [
      canReact && { label: t('chat.react'), icon: ICONS.react, run: anchor => openReactions(anchor, e => {
        chatPane?.clearSelection();
        // One reaction per person: choosing the own one again removes it.
        const send = () => client.sendReaction(chat.id, one.id, e === one.reactions.self ? '' : e);
        void (anchor instanceof HTMLButtonElement ? whileBusy(anchor, send) : send()).catch(errorDialog);
      }) },
      canReact && { label: t('chat.reply'), icon: ICONS.reply, run: done(() => chatPane?.reply(one)) },
      one && canEdit(chat, one) && { label: t('chat.edit'), icon: ICONS.edit, run: done(() => chatPane?.edit(one)) },
      canResend(chat, msgs) && { label: t('chat.resend'), icon: ICONS.resend, run: done(() => client.resend(chat.id, [...msgs].sort(byChatOrder).map(m => m.id)).catch(errorDialog)) },
      one && { label: t('chat.messageInfo'), icon: ICONS.info, run: done(() => infoDialog(one)) },
      one && originChat(one) && { label: t('chat.showOriginal'), icon: ICONS.forward, run: done(() => showOriginal(one)) },
      one && pinnable(one) && !chat.left && !chat.isRequest && {
        label: t(one.pinned ? 'chat.unpin' : 'chat.pin'), icon: ICONS.pin, run: done(() => client.setPinned(chat.id, one.id, !one.pinned).catch(errorDialog)),
      },
      one && savable(one) && saveAction(one),
      !!text && { label: t('chat.copy'), icon: ICONS.copy, run: done(() => navigator.clipboard.writeText(text).catch(errorDialog)) },
      { label: t('chat.deleteMessage'), icon: ICONS.trash, run: () => deleteDialog(chat, msgs) },
    ];
    return actions.filter((a): a is MsgAction => !!a);
  }

  function saveAction(m: Message): MsgAction {
    const copy = client.savedCopy(m);
    const run = () => {
      chatPane?.clearSelection();
      const job = copy ? client.deleteMessages(copy.chatId, [copy.id], false) : client.saveToSelf(m.chatId, m.id);
      return job.catch(errorDialog);
    };
    return { label: t(copy ? 'chat.unsave' : 'chat.save'), icon: ICONS.star, run };
  }

  /** Like Android's handleCopyMessage(): several messages get the sender's name whenever it changes. */
  function copyText(msgs: Message[]): string {
    if (msgs.length === 1) return msgs[0].text;
    let last: string | undefined;
    const parts: string[] = [];
    for (const m of msgs) {
      const body = m.text || m.attachments.map(a => a.filename).join(', ');
      if (!body) continue;
      parts.push(m.from === last ? body : `${client.contactName(m.from)}:\n${body}`);
      last = m.from;
    }
    return parts.join('\n\n');
  }

  function openMenu(chat: Chat, m: Message, anchor: HTMLElement, at?: DOMRect, byKeyboard = false) {
    const item = (label: string, d: string, run: () => unknown) => {
      const b = h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); run(); } }, h('span', {}, label));
      b.prepend(icon(d));
      return b;
    };
    const box = h('div', { class: 'menu', role: 'menu' },
      ...messageActions(chat, [m]).map(a => item(a.label, a.icon, () => a.run(anchor))),
      item(t('chat.select'), ICONS.select, () => chatPane?.toggleSelected(m.id)));
    const close = popover(anchor, box, at);
    if (byKeyboard) box.querySelector('button')?.focus();
  }

  /** Pin and archive like Delta Chat's chatlist menu: right click, or a long press on touch screens. */
  function listenForChatMenu(chatList: HTMLElement) {
    listenForItemMenu(chatList, 'li[data-chat]', (li, at) => {
      const chat = client.chats.get(li.dataset.chat!);
      if (!chat) return;
      const set = (v: Chat['visibility']) => () => void client.setVisibility(chat.id, v).catch(errorDialog);
      showMenu(li, at,
        chat.left || chat.isRequest ? null : [t('timer.title'), ICONS.timer, () => timerDialog(chat)],
        chat.visibility === 'pinned' ? [t('chat.unpinChat'), ICONS.pin, set(undefined)] : [t('chat.pinChat'), ICONS.pin, set('pinned')],
        chat.visibility === 'archived' ? [t('chat.unarchive'), ICONS.archive, set(undefined)] : [t('chat.archive'), ICONS.archive, set('archived')]);
    });
  }

  function savedInfo() {
    dialog(t('chat.saved'), h('div', {}, ...(['saved.notes', 'saved.copies', 'saved.sync'] as const).map(k => h('p', {}, t(k)))), [{ label: t('close') }]);
  }

  function leaveChat() {
    chatPane?.unmount();
    chatPane = undefined;
    shown?.view.unmount();
    shown = undefined;
  }

  /** Shows a view other than a chat, or redraws it if `key` is already shown. */
  function showView(key: string, component: Component, props: Record<string, unknown>) {
    if (shown?.key === key) return shown.view.refresh();
    leaveChat();
    shown = { key, view: mountView(pane, component, { client, ...props }) };
  }

  const chatHost: ChatHost = {
    client,
    close: () => { current = undefined; renderAll(); },
    openChatSettings: chat => {
      if (chat.type === 'single' && chat.contact) return showContact(chat.contact, chat.id);
      view = { group: chat.id };
      current = undefined;
      renderAll();
    },
    timerDialog: chat => timerDialog(chat),
    showInvite: chat => showInvite(client, chat.id),
    savedInfo: () => savedInfo(),
    chatAvatar: chat => chatAvatar(client, chat),
    cardAvatar: card => avatar(card.name || card.addr, card.addr, undefined, card.photo ? avatarDataUrl(card.photo) : undefined),
    actions: (chat, msgs) => messageActions(chat, msgs),
    openMenu: (chat, m, anchor, at, byKeyboard) => openMenu(chat, m, anchor, at, byKeyboard),
    openReactedBy: (anchor, m, remove) => openReactedBy(anchor, m, remove),
    authorName: from => authorName(from),
    originChat: m => originChat(m),
    showOriginal: m => showOriginal(m),
    showSaved: m => showSaved(m),
    vcardOf,
    openCard: card => openCard(card),
    openAddress: (addr, ev) => openAddress(addr, ev),
    confirmLink,
    mediaKind: mime => INLINE_IMAGE_TYPES.has(mime) ? 'image' : playableVideo(mime) ? 'video' : undefined,
    registerMedia: (el, file) => mediaFiles.set(el, file),
    lightbox,
    canEdit,
    errorDialog,
  };

  function renderPane() {
    const chat = current ? client.chats.get(current) : undefined;
    if (chat && client.isBlockedChat(chat)) {
      current = undefined;
      return renderAll();
    }
    const closeView = () => { view = undefined; renderAll(); };
    if (view === 'newChat') {
      return showView('newChat', NewChatView, { open, profile: (fp: string) => showContact(fp, 'newChat'), close: closeView });
    }
    if (typeof view === 'object' && 'group' in view) {
      const chatId = view.group;
      if (!client.chats.has(chatId)) return closeView();
      const self = view;
      return showView(`group:${chatId}`, GroupView, {
        chatId, profile: (fp: string) => showContact(fp, self), close: () => open(chatId), deleted: closeView,
      });
    }
    if (typeof view === 'object') {
      const { contact: fp, from } = view;
      const back = () => {
        if (from === 'newChat') view = 'newChat';
        else if (typeof from === 'object' && client.chats.has(from.group)) view = from;
        else if (typeof from === 'string' && client.chats.has(from)) return open(from);
        else view = undefined;
        renderAll();
      };
      if (!client.contacts.has(fp)) return back();
      return showView(`contact:${fp}:${JSON.stringify(from)}`, ContactView, { fp, open, close: back });
    }
    if (view === 'settings') {
      return showView('settings', SettingsView, { rebuild: () => startMain(client, undefined, true), close: closeView });
    }
    if (!chat) {
      leaveChat();
      pane.replaceChildren(h('div', { class: 'placeholder' }, h('p', {}, t('pane.select')), h('p', {}, t('pane.e2e'))));
      return;
    }
    if (chatPane?.chatId !== chat.id) {
      leaveChat();
      chatPane = mountChatPane(pane, chatHost, chat.id);
    } else {
      chatPane.refresh();
    }
    if (!document.hidden) void client.markRead(chat.id);
  }

  function open(chatId: string) {
    current = chatId;
    view = undefined;
    renderAll();
  }

  function openCard(card: VcardContact) {
    const name = card.name || card.addr;
    dialog(name, h('p', {}, t('contacts.chatWith', { name })), [
      { label: t('cancel') },
      {
        label: t('ok'), primary: true, onClick: async () => {
          const fp = await client.importVcardContact(card);
          if (!fp) return;
          if (client.contacts.get(fp)?.blocked) showContact(fp);
          else open(await client.chatWith(fp));
        },
      },
    ]);
  }

  /** A known contact's address offers a chat, others open the mail program. */
  function openAddress(addr: string, ev: Event) {
    const lower = addr.toLowerCase();
    const c = [...client.contacts.values()].find(c => c.publicKey && c.addr === lower && c.fingerprint !== client.config.fingerprint);
    if (!c) return;
    ev.preventDefault();
    const name = client.contactName(c.fingerprint);
    dialog(name, h('p', {}, t('contacts.chatWith', { name })), [
      { label: t('cancel') },
      { label: t('ok'), primary: true, onClick: async () => c.blocked ? showContact(c.fingerprint) : open(await client.chatWith(c.fingerprint)) },
    ]);
  }

  function showContact(fp: string, from?: string | GroupView) {
    view = { contact: fp, from };
    current = undefined;
    renderAll();
  }

  function renderAll() {
    root().querySelector('.layout')?.classList.toggle('chat-open', !!current || !!view);
    sidebar.refresh();
    renderPane();
  }

  let connected = false;
  client.addEventListener('change', ev => {
    const what = (ev as CustomEvent<string>).detail;
    if (what === 'status') {
      if (client.status === 'connected' && !connected) void checkForUpdate();
      connected = client.status === 'connected';
      return sidebar.refresh();
    }
    sidebar.refresh();
    if (what === 'chats' || what === 'contacts' || what === `messages:${current}` || what === 'config') renderPane();
  }, { signal });
  // "Last seen" and the green dot age without any event.
  const tick = setInterval(() => { sidebar.refresh(); renderPane(); }, 60_000);
  signal.addEventListener('abort', () => clearInterval(tick));
  client.addEventListener('incoming', ev => {
    const d = (ev as CustomEvent<Incoming>).detail;
    const chat = client.chats.get(d.chatId);
    if (document.hidden && chat && !chat.isRequest && 'Notification' in window && Notification.permission === 'granted') notify(chat, d);
  }, { signal });

  /** Like Delta Chat's ephemeral timer dialog; the choices of Delta Chat Desktop. */
  function timerDialog(chat: Chat) {
    const current = chat.ephemeralTimer ?? 0;
    const choices = [0, 300, 1800, 3600, 86_400, 604_800, 3_024_000, 31_536_000];
    if (!choices.includes(current)) choices.push(current);
    const select = h('select', { 'aria-label': t('timer.title') },
      ...choices.sort((a, b) => a - b).map(s => h('option', { value: String(s), selected: s === current }, s ? formatDuration(s) : t('timer.off'))));
    dialog(t('timer.title'), h('div', {}, h('p', {}, t('timer.text')), select), [
      { label: t('cancel') },
      { label: t('save'), primary: true, onClick: () => client.setEphemeralTimer(chat.id, Number(select.value)) },
    ]);
  }

  /** Like Delta Chat's notifications: one per chat, replaced by the next one. */
  function notify(chat: Chat, d: Incoming) {
    const details = client.notifyDetails;
    const sender = client.contactName(d.from);
    const m = client.messages.get(chat.id)?.find(x => x.id === d.msgId);
    const group = chat.type === 'group';
    let body = t('chat.newMessage');
    if (details === 'all' && d.reaction) body = t('notify.reacted', { name: sender, reaction: d.reaction });
    else if (details === 'all' && m) body = `${group ? `${sender}: ` : ''}${m.text || attachmentKind(m.attachments[0]?.mime ?? '')}`;
    else if (details === 'sender' && group) body = `${sender}: ${body}`;
    const title = details === 'none' ? 'Kitepost' : client.chatTitle(chat);
    const n = new Notification(title, {
      body: body.length > 200 ? `${body.slice(0, 199)}…` : body, tag: chat.id,
      icon: details === 'none' ? undefined
        : chatImage(client, chat) || avatarImage(client.chatTitle(chat), chatAvatarKey(client, chat)),
      renotify: true,
    } as NotificationOptions);
    n.onclick = () => {
      window.focus();
      open(chat.id);
      n.close();
    };
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (current) void client.markRead(current);
    client.poke();
  }, { signal });
  renderAll();
  client.start();
  void handoffAvailable(handoffBase(), client.config.addr).then(setCanHandoff);
}

type Incoming = { chatId: string; from: string; msgId: string; reaction?: string };
