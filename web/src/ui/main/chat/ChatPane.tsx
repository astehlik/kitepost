import {
  defineComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  reactive,
  ref,
  shallowRef,
  watch,
  type VNode,
} from 'vue';
import { formatDuration } from '../../../dc/client';
import { byChatOrder, type Chat, type Message } from '../../../dc/types';
import { t } from '../../../i18n';
import { formatAgo } from '../../lib/format';
import { ICONS } from '../../icons';
import { Composer, type ComposerApi } from './Composer';
import { CHAT_CHANGES, useMain } from '../state';
import { chatActions, provideChatActions } from './actions';
import { MessageItem } from './Message';
import { chatScroll, type ChatScroll, type JumpState } from './scroll';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/IconButton';
import { chatAvatar } from '../../components/Avatar';
import { busyClick } from '../../overlays/dialog';
import { savedInfo, timerDialog } from '../../dialogs/chat';
import { showInvite } from '../../dialogs/invite';
import { useOverlays } from '../../overlays/host';
import { useCalls } from '../call/calls';

/** Like Delta Chat's "N new messages" marker: before the oldest of the chat's unread messages. */
function unreadDivider(chat: Chat, msgs: Message[]) {
  if (!chat.unread) return undefined;
  const incoming = msgs.filter(m => m.from !== 'self' && !m.info);
  const first = incoming[Math.max(0, incoming.length - chat.unread)];
  if (!first) return undefined;
  const n = chat.unread;
  return { before: first.id, text: () => (n === 1 ? t('chat.unreadOne') : t('chat.unread', { n })) };
}

/** Messages rendered when a chat opens and added with every step back in its history. */
const BATCH = 100;
/** Older messages rendered before a message that is jumped to or the unread divider. */
const CONTEXT = 20;
/** How long a message must stay in view of a visible page before it counts as read. */
const READ_AFTER = 2000;

/** Long press on touch screens and Ctrl/Cmd+click select messages, like Android's action mode. */
function listenForSelection(
  list: HTMLElement,
  selecting: () => boolean,
  toggle: (id: string) => void,
  menu: (id: string, msg: HTMLElement, at: DOMRect) => void,
  signal: AbortSignal,
) {
  const msgOf = (target: EventTarget | null) =>
    (target as Element | null)?.closest<HTMLElement>('.msg[data-id], .info[data-id]');
  let press: { timer: number; x: number; y: number } | undefined;
  let longPressed = false;
  let touch = false;
  const cancel = () => {
    if (press) clearTimeout(press.timer);
    press = undefined;
  };
  list.addEventListener(
    'pointerdown',
    ev => {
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
    },
    { signal },
  );
  list.addEventListener(
    'pointermove',
    ev => {
      if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancel();
    },
    { signal },
  );
  list.addEventListener('pointerup', cancel, { signal });
  list.addEventListener('pointercancel', cancel, { signal });
  list.addEventListener(
    'contextmenu',
    ev => {
      const msg = msgOf(ev.target);
      if (!msg || window.getSelection()?.toString() || (ev.target as Element).closest('a.link')) return;
      ev.preventDefault();
      if (!touch && !selecting()) menu(msg.dataset.id!, msg, new DOMRect(ev.clientX, ev.clientY, 0, 0));
    },
    { signal },
  );
  // Capturing, so that in selection mode a tap on a quote or reaction selects instead.
  list.addEventListener(
    'click',
    ev => {
      const msg = msgOf(ev.target);
      const link = (ev.target as Element).closest('a');
      const selects = selecting() ? !link?.hasAttribute('download') : !link && (ev.ctrlKey || ev.metaKey);
      if (longPressed || (msg && selects)) {
        ev.preventDefault();
        ev.stopPropagation();
        if (!longPressed && msg) toggle(msg.dataset.id!);
        longPressed = false;
      }
    },
    { capture: true, signal },
  );
}

/** The open chat: its messages, the composer, and the selection of messages. */
export const ChatPane = defineComponent({
  props: { chatId: { type: String, required: true } },
  setup(props) {
    const ov = useOverlays();
    const calls = useCalls();
    const { chatId } = props;
    const main = useMain();
    const { client } = main;
    const messages = () => client.messages.get(chatId) ?? [];
    const version = () => main.version(...CHAT_CHANGES(chatId));
    const selected = reactive(new Set<string>());
    const flash = ref<string>();
    let flashTimer: number | undefined;
    const jump = reactive<JumpState>({ visible: false, unseen: 0 });
    const pinnedAt = ref<{ ids: string; id: string }>();
    const list = ref<HTMLElement>();
    const dividerEl = ref<HTMLElement>();
    const divider = unreadDivider(client.chats.get(chatId)!, messages());
    // The oldest rendered message; a message rather than an index, so that new and deleted messages do not shift it.
    const first = shallowRef<Message>();
    const firstIndex = (msgs: Message[]) => {
      const from = first.value;
      if (!from) return 0;
      const i = msgs.findIndex(m => byChatOrder(m, from) >= 0);
      return i < 0 ? msgs.length : i;
    };
    const showFrom = (msgs: Message[], index: number) => {
      first.value = msgs[Math.max(0, index)];
    };
    {
      const msgs = messages();
      const unread = divider ? msgs.findIndex(m => m.id === divider.before) - CONTEXT : msgs.length;
      showFrom(msgs, Math.min(msgs.length - BATCH, unread));
    }
    const listeners = new AbortController();
    let scroll: ChatScroll | undefined;
    const composer = ref<ComposerApi>();
    let shownIds = new Set<string>();
    const dividerGone = ref(false);
    const hideDivider = () => {
      scroll?.release(dividerEl.value);
      const restore = scroll?.keepPosition();
      dividerGone.value = true;
      void nextTick(() => restore?.());
    };

    // Before the redraw, which changes what is shown and where the list ends.
    watch(version, () => {
      if (divider && !dividerGone.value && !client.chats.get(chatId)?.unread) hideDivider();
      const known = shownIds;
      const wasAtEnd = scroll?.atEnd() ?? true;
      void nextTick(() => {
        const msgs = messages();
        const ids = new Set(msgs.map(m => m.id));
        for (const id of selected) if (!ids.has(id)) selected.delete(id);
        const fresh = msgs.filter(m => !known.has(m.id));
        const arrived = fresh.filter(m => m.from !== 'self' && !m.info).length;
        if (fresh.some(m => m.from === 'self' && !m.info) || (arrived && wasAtEnd)) scroll?.toEnd();
        else scroll?.arrived(arrived);
        // A chat that stays open at its end would otherwise keep every message that arrives.
        if (!selected.size && scroll?.atEnd() && msgs.length - firstIndex(msgs) > 2 * BATCH)
          showFrom(msgs, msgs.length - BATCH);
      });
    });

    function loadOlder() {
      const msgs = messages();
      const from = firstIndex(msgs);
      if (!from) return;
      const restore = scroll?.keepPosition();
      showFrom(msgs, from - BATCH);
      void nextTick(() => restore?.());
    }

    let older: IntersectionObserver | undefined;
    const watchOlder = () => {
      // A new element for every batch, so that the observer reports it even if it stays near.
      const el = list.value?.querySelector(':scope > .older');
      if (el) older?.observe(el);
    };
    onMounted(() => {
      older = new IntersectionObserver(
        entries => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            older!.unobserve(e.target);
            loadOlder();
          }
        },
        { root: list.value, rootMargin: '100% 0px' },
      );
      watchOlder();
    });
    onUpdated(watchOlder);

    function jumpTo(id: string) {
      const msgs = messages();
      const index = msgs.findIndex(m => m.id === id);
      if (index >= 0 && index < firstIndex(msgs)) {
        showFrom(msgs, index - CONTEXT);
        void nextTick(() => jumpTo(id));
        return;
      }
      const node = list.value?.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (!node) return;
      scroll?.center(node);
      flash.value = id;
      clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => (flash.value = undefined), 1200);
    }

    const toggleSelected = (id: string) => {
      if (!selected.delete(id)) selected.add(id);
    };
    const clearSelection = () => selected.clear();
    const actions = chatActions(main, {
      clearSelection,
      toggleSelected,
      reply: m => composer.value?.reply(m),
      edit: m => composer.value?.edit(m),
    });
    provideChatActions(actions);

    const takeJump = () => {
      const id = main.nav.jump;
      if (!id) return;
      main.nav.jump = undefined;
      void nextTick(() => jumpTo(id));
    };
    watch(() => main.nav.jump, takeJump);
    const dropTarget = { chatId, attach: (files: File[]) => void composer.value?.attach(files) };

    onMounted(() => {
      scroll = chatScroll(list.value!, dividerEl.value, state => Object.assign(jump, state));
      listenForSelection(
        list.value!,
        () => selected.size > 0,
        toggleSelected,
        (id, msg, at) => {
          const chat = client.chats.get(chatId);
          const m = messages().find(x => x.id === id);
          if (chat && m) actions.openMenu(chat, m, msg, at);
        },
        listeners.signal,
      );
      document.addEventListener(
        'keydown',
        ev => {
          if (ev.key === 'Escape' && selected.size && !document.querySelector('dialog[open], .popover'))
            clearSelection();
        },
        { signal: listeners.signal },
      );
      main.chatPane.value = dropTarget;
      takeJump();
    });

    // Read receipts and the end of the unread divider wait until a message has been seen.
    const inView = new Map<string, number>();
    let lastRead: string | undefined;
    let readTimer = 0;
    const since = () => (document.hidden ? Infinity : Date.now());
    const checkRead = () => {
      clearTimeout(readTimer);
      const now = Date.now();
      const newest = messages().findLast(m => (inView.get(m.id) ?? Infinity) <= now - READ_AFTER);
      if (newest && newest.id !== lastRead) {
        lastRead = newest.id;
        void client.markRead(chatId, newest.id);
      }
      const pending = [...inView.values()].filter(t => t > now - READ_AFTER && t < Infinity);
      if (pending.length) readTimer = window.setTimeout(checkRead, Math.min(...pending) + READ_AFTER - now);
    };
    let seen: IntersectionObserver | undefined;
    const watchSeen = () => {
      for (const el of list.value?.querySelectorAll(':scope > [data-id]') ?? []) seen?.observe(el);
    };
    onMounted(() => {
      seen = new IntersectionObserver(
        entries => {
          for (const e of entries) {
            const id = (e.target as HTMLElement).dataset.id!;
            // Half of the message, or half of the list for messages taller than that.
            const enough =
              e.isIntersecting &&
              (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= (e.rootBounds?.height ?? Infinity) / 2);
            if (!enough) inView.delete(id);
            else if (!inView.has(id)) inView.set(id, since());
          }
          checkRead();
        },
        { root: list.value, threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
      );
      watchSeen();
      document.addEventListener(
        'visibilitychange',
        () => {
          for (const id of inView.keys()) inView.set(id, since());
          checkRead();
        },
        { signal: listeners.signal },
      );
    });
    onUpdated(watchSeen);

    onBeforeUnmount(() => {
      clearTimeout(readTimer);
      clearTimeout(flashTimer);
      seen?.disconnect();
      scroll?.stop();
      older?.disconnect();
      listeners.abort();
      if (main.chatPane.value === dropTarget) main.chatPane.value = undefined;
    });

    function header(chat: Chat) {
      const contact = chat.contact ? client.contacts.get(chat.contact) : undefined;
      const subtitle =
        chat.type === 'self'
          ? t('chat.savedSubtitle')
          : chat.type === 'group'
            ? t('chat.members', { n: chat.members.length + 1 })
            : contact?.lastSeen
              ? t('chat.lastSeen', { when: formatAgo(contact.lastSeen) })
              : '';
      const timerLabel = chat.ephemeralTimer
        ? t('timer.current', { duration: formatDuration(chat.ephemeralTimer) })
        : '';
      const settings = () => main.openChatSettings(chat);
      const callable = chat.type === 'single' && !chat.isRequest && !!contact?.publicKey;
      const inCall = !!calls.state.call && calls.state.call.phase !== 'ended';
      return (
        <header class="chathead">
          <button class="back" onClick={main.closeChat}>
            ‹
          </button>
          {chatAvatar(client, chat)}
          <button type="button" class="who" title={t('chat.settings')} onClick={settings}>
            <strong>{client.chatTitle(chat)}</strong>
            {subtitle ? <small>{subtitle}</small> : null}
          </button>
          {chat.ephemeralTimer ? (
            <button
              class="icon-button"
              title={timerLabel}
              aria-label={timerLabel}
              onClick={() => timerDialog(ov, client, chat)}
            >
              <Icon d={ICONS.timer} />
            </button>
          ) : null}
          {chat.type === 'group' ? (
            <button onClick={busyClick(ov, () => showInvite(ov, client, chat.id))}>{t('invite.link')}</button>
          ) : null}
          {callable
            ? [
                <button
                  class="icon-button start-call"
                  title={t('call.audio')}
                  aria-label={t('call.audio')}
                  disabled={inCall}
                  onClick={() => void calls.start(chat.id, false)}
                >
                  <Icon d={ICONS.phone} />
                </button>,
                <button
                  class="icon-button start-call"
                  title={t('call.video')}
                  aria-label={t('call.video')}
                  disabled={inCall}
                  onClick={() => void calls.start(chat.id, true)}
                >
                  <Icon d={ICONS.video} />
                </button>,
              ]
            : null}
          {chat.type === 'self' ? (
            <button
              class="icon-button"
              title={t('saved.about')}
              aria-label={t('saved.about')}
              onClick={() => savedInfo(ov)}
            >
              <Icon d={ICONS.info} />
            </button>
          ) : null}
          <button
            class="icon-button edit-chat"
            title={t('chat.settings')}
            aria-label={t('chat.settings')}
            onClick={settings}
          >
            <Icon d={ICONS.edit} />
          </button>
        </header>
      );
    }

    function selectionBar(chat: Chat, msgs: Message[]) {
      return (
        <header class="selbar">
          <IconButton d={ICONS.close} label={t('chat.selectCancel')} onClick={clearSelection} />
          <strong class="count">{t('chat.selected', { n: msgs.length })}</strong>
          {actions.actions(chat, msgs).map(a => (
            <IconButton d={a.icon} label={a.label} onClick={ev => a.run(ev.currentTarget as HTMLElement)} />
          ))}
        </header>
      );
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
      return (
        <button type="button" class="pinbar" onClick={step}>
          <Icon d={ICONS.pin} />
          <span>
            <strong>{label}</strong>
            <span>{m.text || m.attachments[0]?.filename || ''}</span>
          </span>
        </button>
      );
    }

    function footer(chat: Chat) {
      if (!chat.isRequest) return <Composer ref={composer} chatId={chatId} left={chat.left} />;
      return (
        <div class="request">
          <span>{t('chat.request')}</span>
          <button class="primary" onClick={busyClick(ov, () => client.acceptChat(chatId, true))}>
            {t('accept')}
          </button>
          <button
            onClick={busyClick(ov, async () => {
              await client.blockChat(chatId);
              main.closeChat();
            })}
          >
            {t('block')}
          </button>
        </div>
      );
    }

    return () => {
      const rev = version();
      const chat = client.chats.get(chatId);
      if (!chat) return null;
      const msgs = messages();
      shownIds = new Set(msgs.map(m => m.id));
      const chosen = msgs.filter(m => selected.has(m.id));
      const from = firstIndex(msgs);
      const items: VNode[] = from ? [<div class="older" key={`older-${from}`} aria-hidden="true" />] : [];
      for (const m of msgs.slice(from)) {
        if (m.id === divider?.before && !dividerGone.value)
          items.push(
            <div class="unread-divider" key="unread-divider" ref={dividerEl}>
              {divider.text()}
            </div>,
          );
        items.push(
          <MessageItem
            key={m.id}
            chat={chat}
            m={m}
            rev={rev}
            selected={selected.has(m.id)}
            flash={flash.value === m.id}
            jumpTo={jumpTo}
          />,
        );
      }
      return (
        <>
          {chosen.length ? selectionBar(chat, chosen) : header(chat)}
          {pinBar(msgs)}
          <div class="scroller">
            <div class={chosen.length ? 'messages selecting' : 'messages'} ref={list}>
              {items}
            </div>
            <button
              type="button"
              class="jump"
              hidden={!jump.visible}
              title={t('chat.jumpToEnd')}
              aria-label={t('chat.jumpToEnd')}
              onClick={() => scroll?.toEnd()}
            >
              <Icon d={ICONS.down} />
              <span class="count" hidden={!jump.unseen}>
                {jump.unseen}
              </span>
            </button>
          </div>
          {footer(chat)}
        </>
      );
    };
  },
});
