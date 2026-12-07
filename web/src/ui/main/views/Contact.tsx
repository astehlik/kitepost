import { defineComponent, ref, type PropType } from 'vue';
import { t } from '../../../i18n';
import { formatAgo } from '../../lib/format';
import { textDialog, busyClick, errorDialog } from '../../overlays/dialog';
import { shareContactDialog } from '../../dialogs/contacts';
import { Avatar } from '../../components/Avatar';
import { clearChatSection, deleteChatSection, fingerprintRows, viewProps } from './parts';
import { ViewHeader } from './ViewHeader';
import { Field } from '../../components/Field';
import { Section } from '../../components/Section';
import { useMain, VIEW_CHANGES } from '../state';
import { useOverlays } from '../../overlays/host';

/** Like Delta Chat's contact profile, in place of a chat. */
export const ContactView = defineComponent({
  props: {
    ...viewProps,
    fp: { type: String, required: true },
    open: { type: Function as PropType<(chatId: string) => void>, required: true },
  },
  setup(props) {
    const ov = useOverlays();
    const main = useMain();
    const { client } = main;
    const { fp, open, close } = props;
    const nickname = ref(client.contacts.get(fp)?.nickname ?? '');
    const saveNickname = () => {
      void client.setNickname(fp, nickname.value).catch(e => errorDialog(ov, e));
    };
    // The nickname is saved on blur, i.e. by this click; close only once it is stored.
    const closeSaved = busyClick(ov, async () => {
      await client.saved();
      close();
    });

    return () => {
      main.version(...VIEW_CHANGES);
      const c = client.contacts.get(fp);
      if (!c) return null;
      const name = nickname.value.trim() || c.name || c.addr;
      const chat = client.chats.get(`c-${fp}`);
      const shared = client.sortedChats().filter(g => g.type === 'group' && !g.left && g.members.includes(fp));
      const confirmBlock = () =>
        textDialog(ov, name, t(c.blocked ? 'contact.unblockAsk' : 'contact.blockAsk').split('\n\n'), [
          { label: t('cancel') },
          {
            label: t(c.blocked ? 'contact.unblock' : 'contact.block'),
            primary: true,
            onClick: () => client.setBlocked(fp, !c.blocked),
          },
        ]);
      const confirmDelete = () =>
        textDialog(ov, name, t('contact.deleteAsk'), [
          { label: t('cancel') },
          {
            label: t('contact.delete'),
            primary: true,
            onClick: async () => {
              await client.deleteContact(fp);
              close();
            },
          },
        ]);
      const relays = [...new Set([c.addr, ...c.relays])];
      return (
        <div class="settings contact">
          <ViewHeader title={name} onClose={closeSaved} />
          <div class="settings-body">
            <section>
              <div class="profile-head">
                <Avatar name={name} hueKey={c.addr} image={c.avatar} />
                <span class="names">
                  <strong>{name}</strong>
                  {c.lastSeen ? <small>{t('chat.lastSeen', { when: formatAgo(c.lastSeen) })}</small> : null}
                </span>
              </div>
              <div class="row">
                {c.blocked ? null : (
                  <button class="primary" onClick={busyClick(ov, async () => open(await client.chatWith(fp)))}>
                    {t('contact.sendMessage')}
                  </button>
                )}
                {c.publicKey ? (
                  <button onClick={() => shareContactDialog(ov, client, fp, open)}>{t('contact.share')}</button>
                ) : null}
              </div>
            </section>
            <section>
              <Field label={t('group.name')} hint={t('contact.nicknameHint', { name: c.name || c.addr })}>
                <input
                  type="text"
                  maxlength="100"
                  placeholder={c.name || c.addr}
                  value={nickname.value}
                  onInput={(ev: Event) => {
                    nickname.value = (ev.target as HTMLInputElement).value;
                  }}
                  onChange={saveNickname}
                />
              </Field>
            </section>
            <Section title={t('contact.sharedChats')}>
              {shared.length ? (
                <ul class="member-list">
                  {shared.map(g => (
                    <li key={g.id}>
                      <button type="button" class="link" onClick={() => open(g.id)}>
                        {client.chatTitle(g)}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t('contact.noSharedChats')}</p>
              )}
            </Section>
            <Section title={t('e2e.title')}>
              <p>{t(c.verified ? 'e2e.invite' : 'e2e.compare')}</p>
              {fingerprintRows(client, fp)}
              <h4>{t(relays.length > 1 ? 'contact.relays' : 'contact.relay')}</h4>
              <ul class="relays">
                {relays.map(r => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </Section>
            <Section title={t(c.blocked ? 'contact.unblock' : 'contact.block')}>
              <p>{t(c.blocked ? 'contact.blockedText' : 'contact.blockText')}</p>
              <div class="row">
                <button class={c.blocked ? '' : 'danger'} onClick={confirmBlock}>
                  {t(c.blocked ? 'contact.unblock' : 'contact.block')}
                </button>
              </div>
            </Section>
            {chat ? clearChatSection(ov, client, chat) : null}
            {chat ? deleteChatSection(ov, client, chat, t('chat.deleteKeepContact', { name }), close) : null}
            {c.hidden ? null : (
              <Section title={t('contact.delete')}>
                <p>{t('contact.deleteText')}</p>
                <div class="row">
                  <button class="danger" onClick={confirmDelete}>
                    {t('contact.delete')}
                  </button>
                </div>
              </Section>
            )}
          </div>
        </div>
      );
    };
  },
});
