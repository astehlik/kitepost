import type { DcClient } from '../../dc/client';
import type { Chat, Message } from '../../dc/types';
import { t } from '../../i18n';

export const authorName = (client: DcClient, from: string) => (from === 'self' ? t('me') : client.contactName(from));

/** The chat of the message that `m` is a saved copy of. */
export function originChat(client: DcClient, m: Message): Chat | undefined {
  const orig = client.originalOf(m);
  return orig && client.chats.get(orig.chatId);
}
