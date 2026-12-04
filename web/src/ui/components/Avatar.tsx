import { defineComponent, ref, type PropType, type VNode } from 'vue';
import type { DcClient } from '../../dc/client';
import type { Chat } from '../../dc/types';
import { t } from '../../i18n';
import { ICONS } from '../icons';
import { avatarFromFile, avatarHue, busyClick, chatAvatarKey, chatImage, errorDialog } from '../widgets';
import { Icon } from './Icon';

/** Letter avatar with a stable color per `hueKey`, like Delta Chat's; `action` avatars take their color from the stylesheet. */
export function Avatar({ name, hueKey, image, icon, action, seen }:
  { name: string; hueKey: string; image?: string; icon?: string; action?: boolean; seen?: boolean }) {
  const cls = ['avatar', action ? 'action' : '', seen ? 'seen' : ''].filter(Boolean).join(' ');
  return <span class={cls} aria-hidden="true" style={action ? undefined : { background: `hsl(${avatarHue(hueKey)} 42% 42%)` }}>
    {image ? <img src={image} alt="" /> : icon ? <Icon d={icon} /> : <span>{([...name.trim()][0] ?? '?').toUpperCase()}</span>}
  </span>;
}

/** A function rather than a component: Vue would skip redrawing a component whose `chat` object was changed in place. */
export function chatAvatar(client: DcClient, chat: Chat) {
  if (chat.type === 'self') return <Avatar name="" hueKey="self" icon={ICONS.star} />;
  const contact = chat.type === 'single' ? client.contacts.get(chat.contact ?? '') : undefined;
  return <Avatar name={client.chatTitle(chat)} hueKey={chatAvatarKey(client, chat)} image={chatImage(client, chat)}
    seen={!!contact && client.freshness(contact) === 'recent'} />;
}

export const AvatarPicker = defineComponent({
  props: {
    preview: { type: Function as PropType<() => VNode>, required: true },
    current: { type: Function as PropType<() => string | undefined>, required: true },
    set: { type: Function as PropType<(dataUrl: string | undefined) => Promise<unknown>>, required: true },
  },
  setup(props) {
    const picture = ref<HTMLInputElement>();
    const changed = ref(0);
    const redraw = () => { changed.value++; };
    function onChange() {
      const file = picture.value!.files?.[0];
      picture.value!.value = '';
      if (file) void avatarFromFile(file).then(props.set).then(redraw).catch(errorDialog);
    }
    return () => {
      void changed.value;
      return <div class="avatar-row">
        {props.preview()}
        <div class="row">
          <button type="button" onClick={() => picture.value!.click()}>{t('profile.avatarChoose')}</button>
          {props.current() ? <button type="button" onClick={busyClick(async () => { await props.set(undefined); redraw(); })}>{t('profile.avatarRemove')}</button> : null}
        </div>
        <input type="file" accept="image/*" hidden aria-label={t('profile.avatarChoose')} ref={picture} onChange={onChange} />
      </div>;
    };
  },
});
