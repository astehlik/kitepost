import { ref } from 'vue';
import type { DcClient } from '../../dc/client';
import { t } from '../../i18n';
import { dialog, textDialog, busyClick } from '../overlays/dialog';
import { Avatar, chatAvatar } from '../components/Avatar';
import { SearchList, type ListRow } from '../components/SearchList';
import type { Overlays } from '../overlays/host';

/** Sends the contact to a chat, or to a contact without one yet, like Delta Chat's "Share contact". */
export function shareContactDialog(ov: Overlays, client: DcClient, fp: string, open: (id: string) => void) {
  const send = (target: () => Promise<string>) =>
    busyClick(ov, async () => {
      const chatId = await target();
      await client.shareContact(chatId, fp);
      dlg.close();
      open(chatId);
    });
  const rows = (): ListRow[] => [
    ...client
      .sortedChats()
      .filter(c => !c.left && !c.isRequest && c.contact !== fp)
      .map(chat => ({
        key: chat.id,
        name: client.chatTitle(chat),
        sub: chat.type === 'single' ? client.contacts.get(chat.contact ?? '')?.addr : undefined,
        badge: chatAvatar(client, chat),
        onClick: send(async () => chat.id),
      })),
    ...client
      .knownContacts()
      .filter(c => c.fingerprint !== fp && !client.chats.has(`c-${c.fingerprint}`))
      .map(c => {
        const name = client.contactName(c.fingerprint);
        return {
          key: c.fingerprint,
          name,
          sub: c.addr,
          badge: <Avatar name={name} hueKey={c.addr} image={c.avatar} />,
          onClick: send(() => client.chatWith(c.fingerprint)),
        };
      }),
  ];
  const dlg = dialog(
    ov,
    t('contact.shareTitle', { name: client.contactName(fp) }),
    () => (
      <div class="share">
        <SearchList label={t('chat.search')} listClass="pick" rows={rows()} empty={t('contact.shareEmpty')} autofocus />
      </div>
    ),
    [{ label: t('cancel') }],
  );
}

/** Like Delta Chat's "Blocked contacts" in the chat settings. */
export function blockedDialog(ov: Overlays, client: DcClient) {
  const changed = ref(0);
  const unblock = (fp: string) =>
    textDialog(ov, client.contactName(fp), t('contact.unblockAsk'), [
      { label: t('cancel') },
      {
        label: t('contact.unblock'),
        primary: true,
        onClick: async () => {
          await client.setBlocked(fp, false);
          changed.value++;
        },
      },
    ]);
  dialog(
    ov,
    t('contact.blockedTitle'),
    () => {
      void changed.value;
      const blocked = client.blockedContacts();
      return (
        <ul class="member-list">
          {blocked.map(c => (
            <li key={c.fingerprint}>
              <span>
                <strong>{client.contactName(c.fingerprint)}</strong>
                <small>{c.addr}</small>
              </span>
              <button type="button" onClick={() => unblock(c.fingerprint)}>
                {t('contact.unblock')}
              </button>
            </li>
          ))}
          {blocked.length ? null : <li>{t('contact.blockedEmpty')}</li>}
        </ul>
      );
    },
    [{ label: t('close') }],
  );
}
