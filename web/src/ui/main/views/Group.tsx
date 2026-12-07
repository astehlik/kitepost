import { defineComponent, type PropType } from 'vue';
import { t } from '../../../i18n';
import { textDialog } from '../../overlays/dialog';
import { addMembersDialog } from '../../dialogs/group';
import { ICONS } from '../../icons';
import { chatAvatarKey } from '../../lib/avatar';
import { IconButton } from '../../components/IconButton';
import { Avatar } from '../../components/Avatar';
import { AvatarPicker } from '../../components/AvatarPicker';
import { SearchList, type ListRow } from '../../components/SearchList';
import { clearChatSection, deleteChatSection, viewProps } from './parts';
import { ViewHeader } from './ViewHeader';
import { Section } from '../../components/Section';
import { useMain, VIEW_CHANGES } from '../state';
import { useOverlays } from '../../overlays/host';

/** Like Delta Chat's group profile, in place of the chat; Saved messages use it too. */
export const GroupView = defineComponent({
  props: {
    ...viewProps,
    chatId: { type: String, required: true },
    profile: { type: Function as PropType<(fp: string) => void>, required: true },
    deleted: { type: Function as PropType<() => void>, required: true },
  },
  setup(props) {
    const ov = useOverlays();
    const main = useMain();
    const { client } = main;
    const { chatId, profile } = props;
    const image = () => client.chats.get(chatId)?.avatar;
    const confirmLeave = () =>
      textDialog(ov, t('group.leaveTitle'), t('group.leaveText'), [
        { label: t('cancel') },
        { label: t('group.leave'), primary: true, onClick: () => client.leaveGroup(chatId) },
      ]);
    const confirmRemove = (fp: string, name: string) =>
      textDialog(ov, t('group.removeTitle'), t('group.removeText', { name }), [
        { label: t('cancel') },
        { label: t('group.removeConfirm'), primary: true, onClick: () => client.removeMember(chatId, fp) },
      ]);

    function members() {
      const fps = client.chats.get(chatId)?.members ?? [];
      const me = client.config.displayName || t('me');
      const rows: ListRow[] = [
        {
          key: 'self',
          name: me,
          sub: client.config.addr,
          badge: <Avatar name={me} hueKey={client.config.addr} image={client.config.avatar} />,
        },
        ...fps.map(fp => {
          const c = client.contacts.get(fp);
          const name = client.contactName(fp);
          return {
            key: fp,
            name,
            sub: c?.addr,
            badge: <Avatar name={name} hueKey={c?.addr ?? fp} image={c?.avatar} />,
            onClick: () => profile(fp),
            extra: (
              <IconButton
                class="icon-button"
                d={ICONS.close}
                label={t('group.remove', { name })}
                onClick={() => confirmRemove(fp, name)}
              />
            ),
          };
        }),
      ];
      return (
        <section>
          <h3>{t('chat.members', { n: fps.length + 1 })}</h3>
          <SearchList label={t('group.searchMembers')} listClass="members-pick" rows={rows} empty="" />
          <div class="row">
            <button type="button" onClick={() => addMembersDialog(ov, client, client.chats.get(chatId)!)}>
              {t('group.add')}
            </button>
          </div>
        </section>
      );
    }

    return () => {
      main.version(...VIEW_CHANGES);
      const chat = client.chats.get(chatId);
      if (!chat) return null;
      const active = chat.type === 'group' && !chat.left;
      const title = client.chatTitle(chat);
      return (
        <div class="settings chat-info">
          <ViewHeader title={title} onClose={props.close} />
          <div class="settings-body">
            {active ? (
              <Section title={t('group.avatar')}>
                <AvatarPicker
                  preview={() => <Avatar name={title} hueKey={chatAvatarKey(client, chat)} image={image()} />}
                  current={image}
                  set={v => client.setGroupAvatar(chatId, v)}
                />
              </Section>
            ) : null}
            {active ? members() : null}
            <Section title={t('e2e.title')}>
              <p>{t(chat.type === 'self' ? 'e2e.self' : 'e2e.group')}</p>
            </Section>
            {active ? (
              <Section title={t('group.leave')}>
                <p>{t('group.leaveText')}</p>
                <div class="row">
                  <button class="danger" onClick={confirmLeave}>
                    {t('group.leave')}
                  </button>
                </div>
              </Section>
            ) : null}
            {clearChatSection(ov, client, chat)}
            {chat.type === 'self'
              ? null
              : deleteChatSection(ov, client, chat, active ? t('chat.deleteKeepGroup') : '', props.deleted)}
          </div>
        </div>
      );
    };
  },
});
