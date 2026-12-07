import { reactive, ref } from 'vue';
import type { DcClient } from '../../dc/client';
import type { Chat } from '../../dc/types';
import { t } from '../../i18n';
import { dialog } from '../overlays/dialog';
import { Avatar } from '../components/Avatar';
import { AvatarPicker } from '../components/AvatarPicker';
import { SearchList } from '../components/SearchList';
import { inputValue } from '../lib/dom';
import { Field } from '../components/Field';
import type { Overlays } from '../overlays/host';

export function groupDialog(ov: Overlays, client: DcClient, open: (id: string) => void) {
  const name = ref('');
  const image = ref<string>();
  const chosen = reactive(new Set<string>());
  const contacts = [...client.contacts.values()]
    .filter(c => c.publicKey && !c.blocked && !c.hidden)
    .map(c => ({ fp: c.fingerprint, label: client.contactName(c.fingerprint) }));
  dialog(
    ov,
    t('group.title'),
    () => (
      <div class="new-group">
        <AvatarPicker
          preview={() => <Avatar name={name.value || t('group.default')} hueKey="new-group" image={image.value} />}
          current={() => image.value}
          set={async v => {
            image.value = v;
          }}
        />
        <Field label={t('group.name')}>
          <input
            type="text"
            maxlength="100"
            placeholder={t('group.namePlaceholder')}
            autofocus
            value={name.value}
            onInput={(ev: Event) => {
              name.value = inputValue(ev);
            }}
          />
        </Field>
        <div class="members">
          {contacts.map(c => (
            <label class="check" key={c.fp}>
              <input
                type="checkbox"
                checked={chosen.has(c.fp)}
                onChange={(ev: Event) => {
                  if ((ev.target as HTMLInputElement).checked) chosen.add(c.fp);
                  else chosen.delete(c.fp);
                }}
              />
              {c.label}
            </label>
          ))}
          {contacts.length ? null : <p>{t('group.addContactsFirst')}</p>}
        </div>
      </div>
    ),
    [
      { label: t('cancel') },
      {
        label: t('create'),
        primary: true,
        onClick: async () => {
          if (!name.value.trim()) throw new Error(t('group.enterName'));
          open(
            await client.createGroup(
              name.value,
              contacts.filter(c => chosen.has(c.fp)).map(c => c.fp),
              image.value,
            ),
          );
        },
      },
    ],
  );
}

export function addMembersDialog(ov: Overlays, client: DcClient, chat: Chat) {
  const candidates = client.knownContacts().filter(c => !chat.members.includes(c.fingerprint));
  const chosen = reactive(new Set<string>());
  dialog(
    ov,
    t('group.add'),
    () => (
      <div class="share">
        <SearchList
          label={t('contacts.search')}
          listClass="pick"
          empty={t('group.noMoreContacts')}
          autofocus
          hideSearch={!candidates.length}
          rows={candidates.map(c => {
            const name = client.contactName(c.fingerprint);
            return {
              key: c.fingerprint,
              name,
              sub: c.addr,
              badge: <Avatar name={name} hueKey={c.addr} image={c.avatar} />,
              checked: chosen.has(c.fingerprint),
              onCheck: (on: boolean) => {
                if (on) chosen.add(c.fingerprint);
                else chosen.delete(c.fingerprint);
              },
            };
          })}
        />
      </div>
    ),
    [
      { label: t('cancel') },
      ...(candidates.length
        ? [
            {
              label: t('group.addConfirm'),
              primary: true,
              onClick: async () => {
                for (const c of candidates.filter(x => chosen.has(x.fingerprint)))
                  await client.addMember(chat.id, c.fingerprint);
              },
            },
          ]
        : []),
    ],
  );
}
