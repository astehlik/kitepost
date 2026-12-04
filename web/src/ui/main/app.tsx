import { canDeleteForAll, canEdit, canResend, DcClient, pinnable, savable } from '../../dc/client';
import { handoffAvailable } from '../../dc/handoff';
import { byChatOrder, type Chat, type Message } from '../../dc/types';
import { t } from '../../i18n';
import type { VcardContact } from '../../dc/vcard';
import { ref, type Component, type VNodeChild } from 'vue';
import { dialog, textDialog, errorDialog } from '../overlays/dialog';
import { formatDateTime } from '../lib/format';
import { whileBusy } from '../lib/dom';
import { mountChatPane, type ChatPaneApi } from './chat/ChatPane';
import { mountSidebar } from './sidebar/Sidebar';
import { showPage } from '../onboarding/screen';
import { ContactView } from './views/Contact';
import { GroupView } from './views/Group';
import { NewChatView } from './views/NewChat';
import { SettingsView } from './views/Settings';
import type { ChatHost, MsgAction } from './chat/host';
import { ICONS } from '../icons';
import { checkForUpdate } from '../update';
import { handoffBase, setCanHandoff } from '../lib/config';
import { attachmentKind } from '../lib/media';
import { authorName, originChat } from '../lib/chat';
import { avatarImage, chatAvatarKey, chatImage } from '../lib/avatar';
import { openReactions } from '../overlays/reactions';
import { showMenu, type MenuItem } from '../overlays/menu';
import { type ViewApi, mountView } from './views/parts';

const Placeholder = () => <div class="placeholder"><p>{t('pane.select')}</p><p>{t('pane.e2e')}</p></div>;

// Listeners of the previous main view, removed when it is rebuilt, e.g. after a language change.
let mainListeners: AbortController | undefined;

export function startMain(client: DcClient, initialChat?: string, initialSettings = false) {
  mainListeners?.abort();
  mainListeners = new AbortController();
  const { signal } = mainListeners;
  let current = initialChat;
  // A contact's profile returns to the chat or list it was opened from.
  type GroupView = { group: string };
  let view: 'settings' | 'newChat' | { contact: string; from?: string | GroupView } | GroupView | undefined = initialSettings ? 'settings' : undefined;
  let shown: { key: string; view: ViewApi } | undefined;
  let chatPane: ChatPaneApi | undefined;

  const droppable = (ev: DragEvent) => {
    const chat = current ? client.chats.get(current) : undefined;
    return !!ev.dataTransfer?.types.includes('Files') && !!chatPane && chatPane.chatId === chat?.id && !chat.isRequest && !chat.left;
  };
  const chatOpen = ref(false);
  const dropping = ref(false);
  const sidebarEl = ref<HTMLElement>();
  const paneEl = ref<HTMLElement>();
  // The sidebar and the pane's content are separate apps; this one only draws the frame around them.
  showPage({
    render: () => <div class={['layout', { 'chat-open': chatOpen.value }]}>
      <aside class="sidebar" ref={sidebarEl} />
      <section class={['pane', { dropping: dropping.value }]} ref={paneEl}
        onDragover={(ev: DragEvent) => {
          if (!droppable(ev)) return;
          ev.preventDefault();
          dropping.value = true;
        }}
        onDragleave={(ev: DragEvent) => { if (!paneEl.value!.contains(ev.relatedTarget as Node | null)) dropping.value = false; }}
        onDrop={(ev: DragEvent) => {
          dropping.value = false;
          if (!droppable(ev)) return;
          ev.preventDefault();
          chatPane?.attach([...ev.dataTransfer?.files ?? []]);
        }} />
    </div>,
  });
  const pane = paneEl.value!;
  const sidebar = mountSidebar(sidebarEl.value!, {
    client,
    current: () => current,
    open: chatId => open(chatId),
    openSettings: () => { view = 'settings'; current = undefined; renderAll(); },
    newChat: () => { view = 'newChat'; current = undefined; renderAll(); },
  });
  window.addEventListener('notify-permission', () => sidebar.refresh(), { signal });
  signal.addEventListener('abort', () => { sidebar.unmount(); leaveChat(); });


  function deleteDialog(chat: Chat, msgs: Message[]) {
    const remove = (forAll: boolean) => async () => {
      await client.deleteMessages(chat.id, msgs.map(m => m.id), forAll);
      chatPane?.clearSelection();
    };
    const self = chat.type === 'self';
    const forAll = canDeleteForAll(chat, msgs);
    const title = msgs.length > 1 ? t('chat.deleteMessagesTitle', { n: msgs.length }) : t('chat.deleteMessageTitle');
    textDialog(title, t(self ? 'chat.deleteMessageTextSelf' : forAll ? 'chat.deleteMessageTextOwn' : 'chat.deleteMessageText'), [
      { label: t('cancel') },
      { label: t(self ? 'chat.delete' : 'chat.deleteForMe'), primary: !forAll, onClick: remove(false) },
      ...forAll ? [{ label: t('chat.deleteForAll'), primary: true, onClick: remove(true) }] : [],
    ]);
  }

  /** Like core's MsgId::get_info(), as far as Kitepost keeps the data. */
  function infoDialog(m: Message) {
    const rows: [string, VNodeChild][] = [[t('info.sent'), `${formatDateTime(m.timestamp)} · ${authorName(client, m.from)}`]];
    if (m.from !== 'self' && m.addedAt) rows.push([t('info.received'), formatDateTime(m.addedAt)]);
    const readBy = Object.entries(m.readBy ?? {});
    if (readBy.length) rows.push([t('info.readBy'), <ul>{readBy.map(([fp, ts]) => <li>{`${client.contactName(fp)} · ${formatDateTime(ts)}`}</li>)}</ul>]);
    rows.push([t('info.state'), t(`state.${m.state}`) + (m.edited ? ` · ${t('chat.edited')}` : '')]);
    rows.push([t('info.encryption'), t('info.e2ee')]);
    const reactions = Object.entries(m.reactions);
    if (reactions.length) rows.push([t('info.reactions'), <ul>{reactions.map(([from, r]) => <li>{`${r} ${authorName(client, from)}`}</li>)}</ul>]);
    for (const a of m.attachments) {
      rows.push([t('info.attachment'), `${a.filename} · ${a.mime} · ${Math.ceil((a.size ?? a.data_b64.length * 3 / 4) / 1024)} KB`]);
    }
    if (m.error) rows.push([t('info.error'), m.error]);
    if (m.id.includes('@')) rows.push([t('info.messageId'), <span class="message-id">{m.id}</span>]);
    dialog(t('chat.messageInfo'), () => <dl class="info-list">{rows.map(([k, v]) => [<dt>{k}</dt>, <dd>{v}</dd>])}</dl>, [{ label: t('close') }]);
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


  /** Android's message actions: all for one message, those that make sense for several. */
  function messageActions(chat: Chat, msgs: Message[]): MsgAction[] {
    const one = msgs.length === 1 ? msgs[0] : undefined;
    const canReact = one && !one.info && !chat.left && !chat.isRequest && one.id.includes('@');
    const done = <T,>(f: () => T) => () => { chatPane?.clearSelection(); return f(); };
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
      one && originChat(client, one) && { label: t('chat.showOriginal'), icon: ICONS.forward, run: done(() => showOriginal(one)) },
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
    showMenu(anchor, [
      ...messageActions(chat, [m]).map((a): MenuItem => [a.label, a.icon, () => a.run(anchor)]),
      [t('chat.select'), ICONS.select, () => chatPane?.toggleSelected(m.id)],
    ], { at, focus: byKeyboard });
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
    actions: (chat, msgs) => messageActions(chat, msgs),
    openMenu: (chat, m, anchor, at, byKeyboard) => openMenu(chat, m, anchor, at, byKeyboard),
    showOriginal: m => showOriginal(m),
    showSaved: m => showSaved(m),
    openCard: card => openCard(card),
    openAddress: (addr, ev) => openAddress(addr, ev),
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
      return showView('placeholder', Placeholder, {});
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
    textDialog(name, t('contacts.chatWith', { name }), [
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
    textDialog(name, t('contacts.chatWith', { name }), [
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
    chatOpen.value = !!current || !!view;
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
