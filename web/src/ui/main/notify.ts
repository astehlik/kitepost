import type { Chat } from '../../dc/types';
import { t } from '../../i18n';
import { avatarImage, chatAvatarKey, chatImage } from '../lib/avatar';
import { attachmentKind, webxdcTitle } from '../lib/media';
import type { Main } from './state';
import { callText } from '../../dc/call-text';
import { isCall } from '../../dc/calls';

export type Incoming = { chatId: string; from: string; msgId: string; reaction?: string };

/** Like Delta Chat's notifications: one per chat, replaced by the next one. */
export function notify(main: Main, chat: Chat, d: Incoming) {
  const { client } = main;
  const details = client.notifyDetails;
  const sender = client.contactName(d.from);
  const m = client.messages.get(chat.id)?.find(x => x.id === d.msgId);
  const group = chat.type === 'group';
  let body = t('chat.newMessage');
  if (details === 'all' && d.reaction) body = t('notify.reacted', { name: sender, reaction: d.reaction });
  else if (details !== 'none' && m && isCall(m)) body = callText(m);
  else if (details === 'all' && m) {
    const a = m.attachments[0];
    const kind = a?.webxdc ? webxdcTitle(a.webxdc) : attachmentKind(a ?? { mime: '' });
    body = `${group ? `${sender}: ` : ''}${m.text || kind}`;
  } else if (details === 'sender' && group) body = `${sender}: ${body}`;
  const title = details === 'none' ? 'Postmännche' : client.chatTitle(chat);
  const n = new Notification(title, {
    body: body.length > 200 ? `${body.slice(0, 199)}…` : body,
    tag: chat.id,
    icon:
      details === 'none'
        ? undefined
        : chatImage(client, chat) || avatarImage(client.chatTitle(chat), chatAvatarKey(client, chat)),
    renotify: true,
  } as NotificationOptions);
  n.onclick = () => {
    window.focus();
    main.open(chat.id);
    n.close();
  };
}
