import type { DcClient } from '../../dc/client';
import type { Chat, Message } from '../../dc/types';
import type { VcardContact } from '../../dc/vcard';
import type { AttachmentData } from '../../wasm';

export type MsgAction = { label: string; icon: string; run: (anchor: HTMLElement) => unknown };

/** What the chat pane takes from the rest of the app, which is not built with Vue yet. */
export interface ChatHost {
  client: DcClient;
  close(): void;
  openChatSettings(chat: Chat): void;
  timerDialog(chat: Chat): void;
  showInvite(chat: Chat): Promise<unknown>;
  savedInfo(): void;
  chatAvatar(chat: Chat): Element;
  cardAvatar(card: VcardContact): Element;
  /** Android's message actions: all for one message, those that make sense for several. */
  actions(chat: Chat, msgs: Message[]): MsgAction[];
  openMenu(chat: Chat, m: Message, anchor: HTMLElement, at?: DOMRect, byKeyboard?: boolean): void;
  openReactedBy(anchor: HTMLElement, m: Message, remove?: () => Promise<unknown>): void;
  authorName(from: string): string;
  originChat(m: Message): Chat | undefined;
  showOriginal(m: Message): void;
  showSaved(m: Message): void;
  vcardOf(a: AttachmentData): VcardContact | undefined;
  openCard(card: VcardContact): void;
  openAddress(addr: string, ev: Event): void;
  confirmLink(href: string): void;
  mediaKind(mime: string): 'image' | 'video' | undefined;
  /** Registers the blob of an image or video for `lightbox`. */
  registerMedia(el: Element, file: { blob: Blob; name: string }): void;
  lightbox(opener: HTMLElement): void;
  canEdit(chat: Chat, m: Message): boolean;
  errorDialog(e: unknown): void;
}
