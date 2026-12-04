import { defineComponent, ref, type PropType } from 'vue';
import { t } from '../../i18n';
import { Avatar } from '../avatar';
import { dialog, formatAgo, h } from '../dom';
import { shareContactDialog } from '../dialogs';
import { busyClick, errorDialog } from '../widgets';
import { clearChatSection, deleteChatSection, field, fingerprintRows, section, viewHeader, viewProps } from './parts';

/** Like Delta Chat's contact profile, in place of a chat. */
export const ContactView = defineComponent({
  props: {
    ...viewProps,
    fp: { type: String, required: true },
    open: { type: Function as PropType<(chatId: string) => void>, required: true },
  },
  setup(props) {
    const { client, fp, open, close } = props;
    const nickname = ref(client.contacts.get(fp)?.nickname ?? '');
    const saveNickname = () => { void client.setNickname(fp, nickname.value).catch(errorDialog); };
    // The nickname is saved on blur, i.e. by this click; close only once it is stored.
    const closeSaved = busyClick(async () => { await client.saved(); close(); });

    return () => {
      void props.rev.value;
      const c = client.contacts.get(fp);
      if (!c) return null;
      const name = nickname.value.trim() || c.name || c.addr;
      const chat = client.chats.get(`c-${fp}`);
      const shared = client.sortedChats().filter(g => g.type === 'group' && !g.left && g.members.includes(fp));
      const blockText = (key: 'contact.blockAsk' | 'contact.unblockAsk') => h('div', {}, ...t(key).split('\n\n').map(p => h('p', {}, p)));
      const confirmBlock = () => dialog(name, blockText(c.blocked ? 'contact.unblockAsk' : 'contact.blockAsk'), [
        { label: t('cancel') },
        { label: t(c.blocked ? 'contact.unblock' : 'contact.block'), primary: true, onClick: () => client.setBlocked(fp, !c.blocked) },
      ]);
      const confirmDelete = () => dialog(name, h('p', {}, t('contact.deleteAsk')), [
        { label: t('cancel') },
        { label: t('contact.delete'), primary: true, onClick: async () => { await client.deleteContact(fp); close(); } },
      ]);
      const relays = [...new Set([c.addr, ...c.relays])];
      return <div class="settings contact">
        {viewHeader(name, closeSaved)}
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
              {c.blocked ? null : <button class="primary" onClick={busyClick(async () => open(await client.chatWith(fp)))}>{t('contact.sendMessage')}</button>}
              {c.publicKey ? <button onClick={() => shareContactDialog(client, fp, open)}>{t('contact.share')}</button> : null}
            </div>
          </section>
          <section>
            {field(t('group.name'),
              <input type="text" maxlength="100" placeholder={c.name || c.addr} value={nickname.value}
                onInput={(ev: Event) => { nickname.value = (ev.target as HTMLInputElement).value; }} onChange={saveNickname} />,
              t('contact.nicknameHint', { name: c.name || c.addr }))}
          </section>
          {section(t('contact.sharedChats'), shared.length
            ? <ul class="member-list">{shared.map(g => <li key={g.id}><button type="button" class="link" onClick={() => open(g.id)}>{client.chatTitle(g)}</button></li>)}</ul>
            : <p>{t('contact.noSharedChats')}</p>)}
          {section(t('e2e.title'), <p>{t(c.verified ? 'e2e.invite' : 'e2e.compare')}</p>, fingerprintRows(client, fp),
            <h4>{t(relays.length > 1 ? 'contact.relays' : 'contact.relay')}</h4>,
            <ul class="relays">{relays.map(r => <li key={r}>{r}</li>)}</ul>)}
          {section(t(c.blocked ? 'contact.unblock' : 'contact.block'),
            <p>{t(c.blocked ? 'contact.blockedText' : 'contact.blockText')}</p>,
            <div class="row"><button class={c.blocked ? '' : 'danger'} onClick={confirmBlock}>{t(c.blocked ? 'contact.unblock' : 'contact.block')}</button></div>)}
          {chat ? clearChatSection(client, chat) : null}
          {chat ? deleteChatSection(client, chat, t('chat.deleteKeepContact', { name }), close) : null}
          {c.hidden ? null : section(t('contact.delete'), <p>{t('contact.deleteText')}</p>,
            <div class="row"><button class="danger" onClick={confirmDelete}>{t('contact.delete')}</button></div>)}
        </div>
      </div>;
    };
  },
});
