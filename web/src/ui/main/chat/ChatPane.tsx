import { createApp, defineComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, type PropType, type VNode } from 'vue';
import { formatDuration } from '../../../dc/client';
import type { Chat, Message } from '../../../dc/types';
import { t } from '../../../i18n';
import { formatAgo } from '../../lib/format';
import { ICONS } from '../../icons';
import { Composer, type ComposerApi } from './Composer';
import type { ChatHost } from './host';
import { MessageItem } from './Message';
import { chatScroll, type ChatScroll, type JumpState } from './scroll';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/IconButton';
import { chatAvatar } from '../../components/Avatar';
import { busyClick } from '../../overlays/dialog';
import { savedInfo, timerDialog } from '../../dialogs/chat';
import { showInvite } from '../../dialogs/invite';

export interface ChatPaneApi {
  readonly chatId: string;
  /** Redraws after the client's data changed. */
  refresh(): void;
  jumpTo(id: string): void;
  toggleSelected(id: string): void;
  clearSelection(): void;
  reply(m: Message): void;
  edit(m: Message): void;
  /** Attaches dropped files; false if the chat takes none. */
  attach(files: File[]): boolean;
  unmount(): void;
}

/** Shows the chat in `el`, which then belongs to Vue until `unmount()`. */
export function mountChatPane(el: HTMLElement, host: ChatHost, chatId: string): ChatPaneApi {
  let api: Omit<ChatPaneApi, 'chatId' | 'unmount'> | undefined;
  const app = createApp(ChatPane, { host, chatId, onReady: (a: typeof api) => { api = a; } });
  app.mount(el);
  return { ...api!, chatId, unmount: () => app.unmount() };
}

/** Like Delta Chat's "N new messages" marker: before the oldest of the chat's unread messages. */
function unreadDivider(chat: Chat, msgs: Message[]) {
  if (!chat.unread) return undefined;
  const incoming = msgs.filter(m => m.from !== 'self' && !m.info);
  const first = incoming[Math.max(0, incoming.length - chat.unread)];
  if (!first) return undefined;
  return { before: first.id, text: chat.unread === 1 ? t('chat.unreadOne') : t('chat.unread', { n: chat.unread }) };
}

/** Long press on touch screens and Ctrl/Cmd+click select messages, like Android's action mode. */
function listenForSelection(list: HTMLElement, selecting: () => boolean, toggle: (id: string) => void,
  menu: (id: string, msg: HTMLElement, at: DOMRect) => void, signal: AbortSignal) {
  const msgOf = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>('.msg[data-id], .info[data-id]');
  let press: { timer: number; x: number; y: number } | undefined;
  let longPressed = false;
  let touch = false;
  const cancel = () => {
    if (press) clearTimeout(press.timer);
    press = undefined;
  };
  list.addEventListener('pointerdown', ev => {
    touch = ev.pointerType === 'touch';
    longPressed = false;
    const msg = msgOf(ev.target);
    if (!touch || !msg || selecting()) return;
    const timer = window.setTimeout(() => {
      press = undefined;
      longPressed = true;
      toggle(msg.dataset.id!);
    }, 500);
    press = { timer, x: ev.clientX, y: ev.clientY };
  }, { signal });
  list.addEventListener('pointermove', ev => {
    if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancel();
  }, { signal });
  list.addEventListener('pointerup', cancel, { signal });
  list.addEventListener('pointercancel', cancel, { signal });
  list.addEventListener('contextmenu', ev => {
    const msg = msgOf(ev.target);
    if (!msg || window.getSelection()?.toString() || (ev.target as Element).closest('a.link')) return;
    ev.preventDefault();
    if (!touch && !selecting()) menu(msg.dataset.id!, msg, new DOMRect(ev.clientX, ev.clientY, 0, 0));
  }, { signal });
  // Capturing, so that in selection mode a tap on a quote or reaction selects instead.
  list.addEventListener('click', ev => {
    const msg = msgOf(ev.target);
    const link = (ev.target as Element).closest('a');
    const selects = selecting() ? !link?.hasAttribute('download') : !link && (ev.ctrlKey || ev.metaKey);
    if (longPressed || (msg && selects)) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!longPressed && msg) toggle(msg.dataset.id!);
      longPressed = false;
    }
  }, { capture: true, signal });
}

const ChatPane = defineComponent({
  props: {
    host: { type: Object as PropType<ChatHost>, required: true },
    chatId: { type: String, required: true },
    onReady: { type: Function as PropType<(api: Omit<ChatPaneApi, 'chatId' | 'unmount'>) => void>, required: true },
  },
  setup(props) {
    const { host, chatId } = props;
    const { client } = host;
    const messages = () => client.messages.get(chatId) ?? [];
    const rev = ref(0);
    const selected = reactive(new Set<string>());
    const flash = ref<string>();
    const jump = reactive<JumpState>({ visible: false, unseen: 0 });
    const pinnedAt = ref<{ ids: string; id: string }>();
    const list = ref<HTMLElement>();
    const dividerEl = ref<HTMLElement>();
    const divider = unreadDivider(client.chats.get(chatId)!, messages());
    const listeners = new AbortController();
    let scroll: ChatScroll | undefined;
    let composer: ComposerApi | undefined;
    const composerReady = (c: ComposerApi) => { composer = c; };
    let shownIds = new Set<string>();

    function refresh() {
      const known = shownIds;
      const wasAtEnd = scroll?.atEnd() ?? true;
      rev.value++;
      void nextTick(() => {
        const msgs = messages();
        const ids = new Set(msgs.map(m => m.id));
        for (const id of selected) if (!ids.has(id)) selected.delete(id);
        const fresh = msgs.filter(m => !known.has(m.id));
        const arrived = fresh.filter(m => m.from !== 'self' && !m.info).length;
        if (fresh.some(m => m.from === 'self' && !m.info) || (arrived && wasAtEnd)) scroll?.toEnd();
        else scroll?.arrived(arrived);
      });
    }

    function jumpTo(id: string) {
      const node = list.value?.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (!node) return;
      scroll?.center(node);
      flash.value = id;
      setTimeout(() => { if (flash.value === id) flash.value = undefined; }, 1200);
    }

    const toggleSelected = (id: string) => { if (!selected.delete(id)) selected.add(id); };
    const clearSelection = () => selected.clear();

    onMounted(() => {
      scroll = chatScroll(list.value!, dividerEl.value, state => Object.assign(jump, state));
      listenForSelection(list.value!, () => selected.size > 0, toggleSelected, (id, msg, at) => {
        const chat = client.chats.get(chatId);
        const m = messages().find(x => x.id === id);
        if (chat && m) host.openMenu(chat, m, msg, at);
      }, listeners.signal);
      document.addEventListener('keydown', ev => {
        if (ev.key === 'Escape' && selected.size && !document.querySelector('dialog[open], .popover')) clearSelection();
      }, { signal: listeners.signal });
    });
    onBeforeUnmount(() => {
      scroll?.stop();
      listeners.abort();
    });

    props.onReady({
      refresh, jumpTo, toggleSelected, clearSelection,
      reply: m => composer?.reply(m),
      edit: m => composer?.edit(m),
      attach: files => {
        if (!composer) return false;
        void composer.attach(files);
        return true;
      },
    });

    function header(chat: Chat) {
      const contact = chat.contact ? client.contacts.get(chat.contact) : undefined;
      const subtitle = chat.type === 'self'
        ? t('chat.savedSubtitle')
        : chat.type === 'group'
        ? t('chat.members', { n: chat.members.length + 1 })
        : contact?.lastSeen ? t('chat.lastSeen', { when: formatAgo(contact.lastSeen) }) : '';
      const timerLabel = chat.ephemeralTimer ? t('timer.current', { duration: formatDuration(chat.ephemeralTimer) }) : '';
      const settings = () => host.openChatSettings(chat);
      return <header class="chathead">
        <button class="back" onClick={host.close}>‹</button>
        {chatAvatar(client, chat)}
        <button type="button" class="who" title={t('chat.settings')} onClick={settings}>
          <strong>{client.chatTitle(chat)}</strong>
          {subtitle ? <small>{subtitle}</small> : null}
        </button>
        {chat.ephemeralTimer
          ? <button class="icon-button" title={timerLabel} aria-label={timerLabel} onClick={() => timerDialog(client, chat)}><Icon d={ICONS.timer} /></button>
          : null}
        {chat.type === 'group' ? <button onClick={busyClick(() => showInvite(client, chat.id))}>{t('invite.link')}</button> : null}
        {chat.type === 'self'
          ? <button class="icon-button" title={t('saved.about')} aria-label={t('saved.about')} onClick={savedInfo}><Icon d={ICONS.info} /></button>
          : null}
        <button class="icon-button edit-chat" title={t('chat.settings')} aria-label={t('chat.settings')} onClick={settings}><Icon d={ICONS.edit} /></button>
      </header>;
    }

    function selectionBar(chat: Chat, msgs: Message[]) {
      return <header class="selbar">
        <IconButton d={ICONS.close} label={t('chat.selectCancel')} onClick={clearSelection} />
        <strong class="count">{t('chat.selected', { n: msgs.length })}</strong>
        {host.actions(chat, msgs).map(a => <IconButton d={a.icon} label={a.label} onClick={ev => a.run(ev.currentTarget as HTMLElement)} />)}
      </header>;
    }

    /** Like core's get_pinned_messages(): the bar starts at the newest and steps back with every tap. */
    function pinBar(msgs: Message[]) {
      const pinned = msgs.filter(m => m.pinned);
      const ids = pinned.map(m => m.id).join(' ');
      const at = pinnedAt.value?.ids === ids ? pinned.find(m => m.id === pinnedAt.value!.id) : undefined;
      const m = at ?? pinned.at(-1);
      if (!m) return null;
      const i = pinned.indexOf(m);
      const label = pinned.length > 1 ? t('chat.pinnedOf', { n: i + 1, count: pinned.length }) : t('chat.pinned');
      const step = () => {
        jumpTo(m.id);
        pinnedAt.value = { ids, id: pinned[(i - 1 + pinned.length) % pinned.length].id };
      };
      return <button type="button" class="pinbar" onClick={step}>
        <Icon d={ICONS.pin} />
        <span><strong>{label}</strong><span>{m.text || m.attachments[0]?.filename || ''}</span></span>
      </button>;
    }

    function footer(chat: Chat) {
      if (!chat.isRequest) return <Composer host={host} chatId={chatId} left={chat.left} onReady={composerReady} />;
      composer = undefined;
      return <div class="request">
        <span>{t('chat.request')}</span>
        <button class="primary" onClick={busyClick(() => client.acceptChat(chatId, true))}>{t('accept')}</button>
        <button onClick={busyClick(async () => { await client.blockChat(chatId); host.close(); })}>{t('block')}</button>
      </div>;
    }

    return () => {
      const version = rev.value;
      const chat = client.chats.get(chatId);
      if (!chat) return null;
      const msgs = messages();
      shownIds = new Set(msgs.map(m => m.id));
      const chosen = msgs.filter(m => selected.has(m.id));
      const items: VNode[] = [];
      for (const m of msgs) {
        if (m.id === divider?.before) items.push(<div class="unread-divider" key="unread-divider" ref={dividerEl}>{divider.text}</div>);
        items.push(<MessageItem key={m.id} host={host} chat={chat} m={m} rev={version}
          selected={selected.has(m.id)} flash={flash.value === m.id} jumpTo={jumpTo} />);
      }
      return <>
        {chosen.length ? selectionBar(chat, chosen) : header(chat)}
        {pinBar(msgs)}
        <div class="scroller">
          <div class={chosen.length ? 'messages selecting' : 'messages'} ref={list}>{items}</div>
          <button type="button" class="jump" hidden={!jump.visible} title={t('chat.jumpToEnd')} aria-label={t('chat.jumpToEnd')}
            onClick={() => scroll?.toEnd()}>
            <Icon d={ICONS.down} />
            <span class="count" hidden={!jump.unseen}>{jump.unseen}</span>
          </button>
        </div>
        {footer(chat)}
      </>;
    };
  },
});
