import { defineComponent, onBeforeUnmount, ref, watchEffect, type PropType } from 'vue';
import { DcClient } from '../../dc/client';
import { handoffAvailable } from '../../dc/handoff';
import { t } from '../../i18n';
import { showPage } from '../page';
import { OverlayHost } from '../overlays/host';
import { handoffBase, setCanHandoff } from '../lib/config';
import { checkForUpdate } from '../update';
import { CallView } from './call/CallView';
import { createCalls, provideCalls } from './call/calls';
import { ChatPane } from './chat/ChatPane';
import { syncHistory } from './history';
import { notify, type Incoming } from './notify';
import { Sidebar } from './sidebar/Sidebar';
import { createMain, provideMain, type Main } from './state';
import { ContactView } from './views/Contact';
import { GroupView } from './views/Group';
import { NewChatView } from './views/NewChat';
import { SettingsView } from './views/Settings';

/** Resolves once the main view is shown. */
export async function startMain(client: DcClient) {
  await showPage(MainView, { client });
  // Started once the main view listens to it.
  client.start();
  void handoffAvailable(handoffBase(), client.config.addr).then(setCanHandoff);
}

const Placeholder = () => (
  <div class="placeholder">
    <p>{t('pane.select')}</p>
    <p>{t('pane.e2e')}</p>
  </div>
);

/** Listens to the client and the page for as long as the main view is shown. */
function listen(main: Main) {
  const { client } = main;
  const listeners = new AbortController();
  const { signal } = listeners;
  let connected = false;
  client.addEventListener(
    'change',
    ev => {
      const what = (ev as CustomEvent<string>).detail;
      if (what === 'status') {
        if (client.status === 'connected' && !connected) void checkForUpdate();
        connected = client.status === 'connected';
      }
      main.changed(what);
    },
    { signal },
  );
  client.addEventListener(
    'incoming',
    ev => {
      const d = (ev as CustomEvent<Incoming>).detail;
      const chat = client.chats.get(d.chatId);
      if (
        document.hidden &&
        chat &&
        !chat.isRequest &&
        'Notification' in window &&
        Notification.permission === 'granted'
      )
        notify(main, chat, d);
    },
    { signal },
  );
  window.addEventListener('notify-permission', () => main.changed('notify'), { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) client.poke();
    },
    { signal },
  );
  const tick = setInterval(() => main.changed('tick'), 60_000);
  signal.addEventListener('abort', () => clearInterval(tick));
  return () => listeners.abort();
}

/** The chat list beside the open chat or view. */
const MainView = defineComponent({
  props: {
    client: { type: Object as PropType<DcClient>, required: true },
  },
  setup(props) {
    const { client } = props;
    const main = createMain(client);
    provideMain(main);
    const calls = createCalls(main);
    provideCalls(calls);
    onBeforeUnmount(calls.listen());
    onBeforeUnmount(listen(main));
    onBeforeUnmount(syncHistory(main));
    const { nav } = main;

    // Leaves a blocked chat, or a profile whose chat or contact is gone.
    watchEffect(() => {
      main.version('chats', 'contacts');
      const chat = nav.chat ? client.chats.get(nav.chat) : undefined;
      if (chat && client.isBlockedChat(chat)) main.closeChat();
      const view = nav.view;
      if (typeof view !== 'object') return;
      if ('group' in view && !client.chats.has(view.group)) main.closeView();
      if ('contact' in view && !client.contacts.has(view.contact)) main.back(view.from);
    });

    const dropping = ref(false);
    const droppable = (ev: DragEvent) => {
      const chat = nav.chat ? client.chats.get(nav.chat) : undefined;
      return (
        !!chat &&
        !!ev.dataTransfer?.types.includes('Files') &&
        main.chatPane.value?.chatId === chat.id &&
        !chat.isRequest &&
        !chat.left
      );
    };

    function pane() {
      const { view } = nav;
      if (view === 'newChat') {
        return (
          <NewChatView
            key="newChat"
            open={main.open}
            profile={(fp: string) => main.showContact(fp, 'newChat')}
            close={main.closeCurrent}
          />
        );
      }
      if (view === 'settings') {
        return <SettingsView key="settings" close={main.closeCurrent} />;
      }
      if (typeof view === 'object' && 'group' in view) {
        const chatId = view.group;
        return (
          <GroupView
            key={`group:${chatId}`}
            chatId={chatId}
            profile={(fp: string) => main.showContact(fp, view)}
            close={main.closeCurrent}
            deleted={main.closeView}
          />
        );
      }
      if (typeof view === 'object') {
        return (
          <ContactView
            key={`contact:${view.contact}:${JSON.stringify(view.from)}`}
            fp={view.contact}
            open={main.open}
            close={main.closeCurrent}
          />
        );
      }
      const chat = nav.chat ? client.chats.get(nav.chat) : undefined;
      return chat ? <ChatPane key={chat.id} chatId={chat.id} /> : <Placeholder />;
    }

    return () => {
      main.version('chats');
      // Below provideMain(), so that dialogs and menus of the main view can use useMain().
      return (
        <OverlayHost>
          <div class={['layout', { 'chat-open': !!nav.chat || !!nav.view }]} inert={!!calls.state.call}>
            <aside class="sidebar">
              <Sidebar />
            </aside>
            <section
              class={['pane', { dropping: dropping.value }]}
              onDragover={(ev: DragEvent) => {
                if (!droppable(ev)) return;
                ev.preventDefault();
                dropping.value = true;
              }}
              onDragleave={(ev: DragEvent) => {
                if (!(ev.currentTarget as Element).contains(ev.relatedTarget as Node | null)) dropping.value = false;
              }}
              onDrop={(ev: DragEvent) => {
                dropping.value = false;
                if (!droppable(ev)) return;
                ev.preventDefault();
                main.chatPane.value?.attach([...(ev.dataTransfer?.files ?? [])]);
              }}
            >
              {pane()}
            </section>
          </div>
          <CallView />
        </OverlayHost>
      );
    };
  },
});
