import { inject, provide, reactive, shallowReactive, shallowRef, type InjectionKey } from 'vue';
import type { DcClient } from '../../dc/client';
import type { Chat } from '../../dc/types';

export type GroupView = { group: string };
/** What the pane shows in place of a chat; a contact's profile returns to where it was opened from. */
export type View = 'settings' | 'newChat' | { contact: string; from?: string | GroupView } | GroupView;

/** The client's change events a chat and the views redraw on; "tick" ages "last seen" without an event. */
export const CHAT_CHANGES = (chatId: string) => ['chats', 'contacts', `messages:${chatId}`, 'config', 'tick'];
export const VIEW_CHANGES = ['chats', 'contacts', 'config', 'tick'];

/** The state of the main view: what is open, and a counter per kind of change of the client's data. */
export function createMain(client: DcClient, initialChat?: string, initialSettings = false) {
  // The client changes its objects in place, so components read these counters to be redrawn.
  const counts = shallowReactive<Record<string, number>>({});
  const nav = reactive<{ chat?: string; view?: View; jump?: string }>({ chat: initialChat, view: initialSettings ? 'settings' : undefined });

  const show = (view: View | undefined) => {
    nav.view = view;
    if (view) nav.chat = undefined;
  };
  const main = {
    client,
    nav,
    /** The open chat pane, which takes dropped files. */
    chatPane: shallowRef<{ chatId: string; attach(files: File[]): void }>(),
    changed(key: string) {
      counts[key] = (counts[key] ?? 0) + 1;
      if (key !== 'tick' && key !== 'notify') counts['*'] = (counts['*'] ?? 0) + 1;
    },
    /** Reads the counters of `keys`, so that the caller is redrawn when one of them changes. */
    version(...keys: string[]) {
      return keys.reduce((n, k) => n + (counts[k] ?? 0), 0);
    },
    /** Opens a chat, scrolled to the message `jump` if given. */
    open(chatId: string, jump?: string) {
      nav.chat = chatId;
      nav.view = undefined;
      nav.jump = jump;
    },
    closeChat: () => { nav.chat = undefined; },
    closeView: () => show(undefined),
    openSettings: () => show('settings'),
    newChat: () => show('newChat'),
    showContact: (fp: string, from?: string | GroupView) => show({ contact: fp, from }),
    openChatSettings(chat: Chat) {
      if (chat.type === 'single' && chat.contact) return main.showContact(chat.contact, chat.id);
      show({ group: chat.id });
    },
    /** What the back button of the open chat or view does: a group's profile returns to its chat. */
    closeCurrent() {
      const view = nav.view;
      if (typeof view === 'object' && 'group' in view) return main.open(view.group);
      if (typeof view === 'object') return main.back(view.from);
      if (view) return show(undefined);
      main.closeChat();
    },
    /** Leaves a contact's profile to where it was opened from, if that still exists. */
    back(from: string | GroupView | undefined) {
      if (from === 'newChat') show('newChat');
      else if (typeof from === 'object' && client.chats.has(from.group)) show(from);
      else if (typeof from === 'string' && client.chats.has(from)) main.open(from);
      else show(undefined);
    },
  };
  return main;
}

export type Main = ReturnType<typeof createMain>;

const MAIN: InjectionKey<Main> = Symbol('main');
export const provideMain = (main: Main) => provide(MAIN, main);
export const useMain = () => inject(MAIN)!;
