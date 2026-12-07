import type { PropType } from 'vue';
import type { DcClient } from '../../../dc/client';
import type { Chat } from '../../../dc/types';
import { t } from '../../../i18n';
import { textDialog } from '../../overlays/dialog';
import { formatFingerprint } from '../../lib/format';
import { Section } from '../../components/Section';
import type { Overlays } from '../../overlays/host';

export function fingerprintRows(client: DcClient, fp: string) {
  const row = (name: string, fp: string) => [<strong>{name}</strong>, <code>{formatFingerprint(fp)}</code>];
  return (
    <div class="fingerprints">
      {row(client.config.displayName || t('me'), client.config.fingerprint)}
      {row(client.contactName(fp), fp)}
    </div>
  );
}

export function deleteChatSection(
  ov: Overlays,
  client: DcClient,
  chat: Chat,
  consequence: string,
  deleted: () => void,
) {
  const confirm = () =>
    textDialog(ov, t('chat.deleteTitle'), t('chat.deleteUndo'), [
      { label: t('cancel') },
      {
        label: t('delete'),
        primary: true,
        onClick: async () => {
          await client.deleteChat(chat.id);
          deleted();
        },
      },
    ]);
  return (
    <Section title={t('chat.deleteChat')}>
      <p>
        {[t(client.config.bccSelf ? 'chat.deleteEverywhere' : 'chat.deleteHere'), consequence]
          .filter(Boolean)
          .join(' ')}
      </p>
      <div class="row">
        <button class="danger" onClick={confirm}>
          {t('chat.deleteChat')}
        </button>
      </div>
    </Section>
  );
}

/** Like Delta Chat's "Clear chat": deletes the messages for this profile and keeps the chat. */
export function clearChatSection(ov: Overlays, client: DcClient, chat: Chat) {
  const confirm = () =>
    textDialog(ov, t('chat.clearTitle'), t('chat.deleteUndo'), [
      { label: t('cancel') },
      { label: t('chat.clear'), primary: true, onClick: () => client.clearChat(chat.id) },
    ]);
  return (
    <Section title={t('chat.clear')}>
      <p>
        {[
          t(client.config.bccSelf ? 'chat.clearEverywhere' : 'chat.clearHere'),
          chat.type === 'self' ? '' : t('chat.clearOthersKeep'),
        ]
          .filter(Boolean)
          .join(' ')}
      </p>
      <div class="row">
        <button onClick={confirm}>{t('chat.clear')}</button>
      </div>
    </Section>
  );
}

/** What every view gets: how to leave it. */
export const viewProps = {
  close: { type: Function as PropType<() => void>, required: true },
} as const;
