import { defineComponent, type PropType } from 'vue';
import { t } from '../../../i18n';
import { textDialog } from '../../overlays/dialog';
import { groupDialog } from '../../dialogs/group';
import { joinDialog } from '../../dialogs/invite';
import { ICONS } from '../../icons';
import { listenForItemMenu, showMenu } from '../../overlays/menu';
import { IconButton } from '../../components/IconButton';
import { Avatar } from '../../components/Avatar';
import { SearchList, type ListRow } from '../../components/SearchList';
import { viewProps } from './parts';
import { ViewHeader } from './ViewHeader';
import { useMain, VIEW_CHANGES } from '../state';
import { useOverlays } from '../../overlays/host';

/** Like Delta Chat's "New chat" screen: new contact and new group, then the contacts. */
export const NewChatView = defineComponent({
  props: {
    ...viewProps,
    open: { type: Function as PropType<(chatId: string) => void>, required: true },
    profile: { type: Function as PropType<(fp: string) => void>, required: true },
  },
  setup(props) {
    const ov = useOverlays();
    const main = useMain();
    const { client } = main;
    const { open, profile } = props;
    const start = (fp: string) => {
      const existing = client.chats.get(`c-${fp}`);
      if (existing) return open(existing.id);
      textDialog(ov, client.contactName(fp), t('contacts.chatWith', { name: client.contactName(fp) }), [
        { label: t('cancel') },
        { label: t('ok'), primary: true, onClick: async () => open(await client.chatWith(fp)) },
      ]);
    };
    const confirmDelete = (fp: string) =>
      textDialog(ov, client.contactName(fp), t('contact.deleteAsk'), [
        { label: t('cancel') },
        { label: t('contact.delete'), primary: true, onClick: () => client.deleteContact(fp) },
      ]);
    const withMenu = (list: HTMLElement) =>
      listenForItemMenu(list, 'li[data-contact]', (li, at) => {
        const fp = li.dataset.contact!;
        showMenu(
          ov,
          li,
          [
            [t('contact.viewProfile'), ICONS.info, () => profile(fp)],
            [t('contact.delete'), ICONS.trash, () => confirmDelete(fp)],
          ],
          { at },
        );
      });
    const action = (key: string, d: string, name: string, onClick: () => void): ListRow => ({
      key,
      name,
      badge: <Avatar name="" hueKey="action" icon={d} action />,
      onClick,
    });

    return () => {
      main.version(...VIEW_CHANGES);
      const rows = client.knownContacts().map((c): ListRow => {
        const name = client.contactName(c.fingerprint);
        return {
          key: c.fingerprint,
          name,
          sub: c.addr,
          attrs: { 'data-contact': c.fingerprint },
          badge: <Avatar name={name} hueKey={c.addr} image={c.avatar} />,
          onClick: () => start(c.fingerprint),
          extra: (
            <IconButton
              class="icon-button"
              d={ICONS.info}
              label={t('contact.viewProfile')}
              onClick={() => profile(c.fingerprint)}
            />
          ),
        };
      });
      return (
        <div class="settings new-chat">
          <ViewHeader title={t('nav.newChat')} onClose={props.close} />
          <SearchList
            label={t('contacts.search')}
            rows={rows}
            empty={t('contacts.empty')}
            withList={withMenu}
            lead={[
              action('add-contact', ICONS.addContact, t('nav.addContact'), () => joinDialog(ov, client, open)),
              action('new-group', ICONS.group, t('nav.newGroup'), () => groupDialog(ov, client, open)),
            ]}
          />
        </div>
      );
    };
  },
});
