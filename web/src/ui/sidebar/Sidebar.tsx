import { createApp, defineComponent, onMounted, ref, watchEffect, type PropType } from 'vue';
import type { DcClient } from '../../dc/client';
import type { AttachmentData } from '../../wasm';
import type { Chat } from '../../dc/types';
import { t } from '../../i18n';
import { busyClick, DomNode, Icon, MetaMark } from '../chat/bits';
import { ICONS } from '../icons';

export interface SidebarHost {
  client: DcClient;
  current(): string | undefined;
  canHandoff(): boolean;
  notifyAsk(): boolean;
  open(chatId: string): void;
  openSettings(): void;
  newChat(): void;
  showInvite(): Promise<unknown>;
  askNotifications(): Promise<unknown>;
  notifyLater(): void;
  phoneDialog(): void;
  exportDialog(): void;
  selfAvatar(name: string): Element;
  chatAvatar(chat: Chat): Element;
  attachmentSummary(a: AttachmentData | undefined): string;
  /** Adds the pin/archive menu to the chat list. */
  listenForChatMenu(list: HTMLElement): void;
  errorDialog(e: unknown): void;
}

export interface SidebarApi {
  refresh(): void;
  unmount(): void;
}

/** Fills `el` with the profile, the notices and the chat list. */
export function mountSidebar(el: HTMLElement, host: SidebarHost): SidebarApi {
  const rev = ref(0);
  const app = createApp(Sidebar, { host, rev });
  app.mount(el);
  return { refresh: () => { rev.value++; }, unmount: () => app.unmount() };
}


const Sidebar = defineComponent({
  props: {
    host: { type: Object as PropType<SidebarHost>, required: true },
    rev: { type: Object as PropType<{ value: number }>, required: true },
  },
  setup(props) {
    const { host } = props;
    const { client } = host;
    const showArchived = ref(false);
    const list = ref<HTMLElement>();
    onMounted(() => host.listenForChatMenu(list.value!));
    watchEffect(() => {
      void props.rev.value;
      if (!client.sortedChats().some(c => c.visibility === 'archived')) showArchived.value = false;
      const unread = client.sortedChats().reduce((n, c) => n + c.unread, 0);
      document.title = unread ? `(${unread}) Kitepost` : 'Kitepost';
    });

    function profile() {
      const name = client.config.displayName || t('me');
      const unsecured = !client.config.secured;
      const label = unsecured ? `${t('nav.settings')} – ${t('backup.attention')}` : t('nav.settings');
      const status = client.status;
      return <header class="profile">
        <div class="me">
          <DomNode node={host.selfAvatar(name)} />
          <span class="who"><strong>{name}</strong></span>
        </div>
        <span class={status === 'connected' ? 'status ok' : 'status'} title={status}>
          {t(status === 'connected' ? 'status.online' : status === 'connecting' ? 'status.connecting' : 'status.offline')}
        </span>
        <button class={unsecured ? 'icon-button attention' : 'icon-button'} title={label} aria-label={label} onClick={host.openSettings}>
          <Icon d={ICONS.settings} />
        </button>
      </header>;
    }

    function keyWarning() {
      const warn = client.foreignKeyWarning;
      return <div class="key-warning" role="alert" hidden={!warn}>
        {warn ? [
          <p>{`${t('key.warning')} ${t(host.canHandoff() ? 'key.replacePhone' : 'key.replaceBackup')}`}</p>,
          <div class="row">
            {host.canHandoff()
              ? <button class="primary" onClick={host.phoneDialog}>{t('profile.phone')}</button>
              : <button class="primary" onClick={host.exportDialog}>{t('profile.export')}</button>}
            <button onClick={busyClick(() => client.hideForeignKeyWarning(), host.errorDialog)}>{t('key.hide')}</button>
          </div>,
        ] : null}
      </div>;
    }

    function notifyBar() {
      const ask = host.notifyAsk();
      return <div class="notify-bar" hidden={!ask}>
        {ask ? [
          <p>{t('notify.ask')}</p>,
          <div class="row">
            <button class="primary" onClick={busyClick(host.askNotifications, host.errorDialog)}>{t('notify.enable')}</button>
            <button onClick={() => { host.notifyLater(); props.rev.value++; }}>{t('notify.later')}</button>
          </div>,
        ] : null}
      </div>;
    }

    function row(chat: Chat, current: string | undefined) {
      const msgs = client.messages.get(chat.id) ?? [];
      const last = msgs[msgs.length - 1];
      const preview = chat.isRequest ? t('list.request')
        : last ? `${last.from === 'self' && !last.info ? t('list.mePrefix') : ''}${last.text || host.attachmentSummary(last.attachments[0])}`
        : chat.type === 'self' ? t('chat.savedSubtitle') : '';
      return <li key={chat.id} class={chat.id === current ? 'active' : ''} data-chat={chat.id} onClick={() => host.open(chat.id)}>
        <DomNode node={host.chatAvatar(chat)} />
        <div class="item">
          <div class="row">
            <strong>{client.chatTitle(chat) || '…'}</strong>
            {chat.visibility === 'pinned' ? <MetaMark d={ICONS.pin} label={t('mark.pinnedChat')} /> : null}
            {chat.unread ? <span class="badge">{String(chat.unread)}</span> : null}
          </div>
          <small>{preview}</small>
        </div>
      </li>;
    }

    function chatList() {
      const chats = client.sortedChats();
      const archived = chats.filter(c => c.visibility === 'archived');
      const inArchive = showArchived.value;
      const current = host.current();
      const rows = (inArchive ? archived : chats.filter(c => c.visibility !== 'archived')).map(c => row(c, current));
      const archivedUnread = archived.reduce((n, c) => n + c.unread, 0);
      return <ul class="chatlist" ref={list}>
        {inArchive
          ? <li key="back" class="archive-link" title={t('list.back')} onClick={() => { showArchived.value = false; }}>
            <Icon d={ICONS.back} /><strong>{t('list.archived')}</strong>
          </li>
          : null}
        {rows}
        {!inArchive && archived.length
          ? <li key="archive" class="archive-link" onClick={() => { showArchived.value = true; }}>
            <Icon d={ICONS.archive} /><strong>{t('list.archived')}</strong>
            <span class="count">{String(archived.length)}</span>
            {archivedUnread ? <span class="badge">{String(archivedUnread)}</span> : null}
          </li>
          : null}
        {!inArchive && !rows.length && !archived.length ? <li key="empty" class="empty">{t('list.empty')}</li> : null}
      </ul>;
    }

    return () => {
      void props.rev.value;
      return <>
        {profile()}
        {keyWarning()}
        {notifyBar()}
        <nav class="nav-actions">
          <button onClick={busyClick(host.showInvite, host.errorDialog)}><Icon d={ICONS.qr} /><span>{t('nav.myInvite')}</span></button>
          <button onClick={host.newChat}><Icon d={ICONS.newChat} /><span>{t('nav.newChat')}</span></button>
        </nav>
        {chatList()}
      </>;
    };
  },
});
