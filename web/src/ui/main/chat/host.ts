import type { DcClient } from '../../../dc/client';
import type { Chat, Message } from '../../../dc/types';
import type { VcardContact } from '../../../dc/vcard';

export type MsgAction = { label: string; icon: string; run: (anchor: HTMLElement) => unknown };

/** What the chat pane takes from the main view: navigation and the message actions. */
export interface ChatHost {
  client: DcClient;
  close(): void;
  openChatSettings(chat: Chat): void;
  /** Android's message actions: all for one message, those that make sense for several. */
  actions(chat: Chat, msgs: Message[]): MsgAction[];
  openMenu(chat: Chat, m: Message, anchor: HTMLElement, at?: DOMRect, byKeyboard?: boolean): void;
  showOriginal(m: Message): void;
  showSaved(m: Message): void;
  openCard(card: VcardContact): void;
  openAddress(addr: string, ev: Event): void;
}
