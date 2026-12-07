import type { DcClient } from '../../dc/client';
import type { Chat } from '../../dc/types';
import { ICONS } from '../icons';
import { avatarHue, chatAvatarKey, chatImage } from '../lib/avatar';
import { avatarLetter } from '../lib/avatar-letter';
import { Icon } from './Icon';

/** Letter avatar with a stable color per `hueKey`, like Delta Chat's; `action` avatars take their color from the stylesheet. */
export function Avatar({
  name,
  hueKey,
  image,
  icon,
  action,
  seen,
}: {
  name: string;
  hueKey: string;
  image?: string;
  icon?: string;
  action?: boolean;
  seen?: boolean;
}) {
  const cls = ['avatar', action ? 'action' : '', seen ? 'seen' : ''].filter(Boolean).join(' ');
  return (
    <span
      class={cls}
      aria-hidden="true"
      style={action ? undefined : { background: `hsl(${avatarHue(hueKey)} 42% 42%)` }}
    >
      {image ? <img src={image} alt="" /> : icon ? <Icon d={icon} /> : <span>{avatarLetter(name)}</span>}
    </span>
  );
}

/** A function rather than a component: Vue would skip redrawing a component whose `chat` object was changed in place. */
export function chatAvatar(client: DcClient, chat: Chat) {
  if (chat.type === 'self') return <Avatar name="" hueKey="self" icon={ICONS.star} />;
  const contact = chat.type === 'single' ? client.contacts.get(chat.contact ?? '') : undefined;
  return (
    <Avatar
      name={client.chatTitle(chat)}
      hueKey={chatAvatarKey(client, chat)}
      image={chatImage(client, chat)}
      seen={!!contact && client.freshness(contact) === 'recent'}
    />
  );
}
