import { createApp, ref, type Component, type PropType } from 'vue';
import type { DcClient } from '../../../dc/client';
import type { Chat } from '../../../dc/types';
import { t } from '../../../i18n';
import { textDialog } from '../../overlays/dialog';
import { ICONS } from '../../icons';
import { formatFingerprint } from '../../lib/format';
import { Icon } from '../../components/Icon';
import { section } from '../../components/form';

export type Rev = { value: number };

export interface ViewApi {
  refresh(): void;
  unmount(): void;
}

/** Shows `component` in `el`; `refresh()` redraws it after the client's data changed. */
export function mountView(el: HTMLElement, component: Component, props: Record<string, unknown>): ViewApi {
  const rev = ref(0);
  const app = createApp(component, { ...props, rev });
  app.mount(el);
  return { refresh: () => { rev.value++; }, unmount: () => app.unmount() };
}

export function viewHeader(title: string, close: (ev: MouseEvent) => void) {
  return <header class="chathead">
    <button class="back" onClick={close}>‹</button>
    <h2 class="who">{title}</h2>
    <button type="button" class="icon-button close" title={t('close')} aria-label={t('close')} onClick={close}><Icon d={ICONS.close} /></button>
  </header>;
}


export function fingerprintRows(client: DcClient, fp: string) {
  const row = (name: string, fp: string) => [<strong>{name}</strong>, <code>{formatFingerprint(fp)}</code>];
  return <div class="fingerprints">{row(client.config.displayName || t('me'), client.config.fingerprint)}{row(client.contactName(fp), fp)}</div>;
}

export function deleteChatSection(client: DcClient, chat: Chat, consequence: string, deleted: () => void) {
  const confirm = () => textDialog(t('chat.deleteTitle'), t('chat.deleteUndo'), [
    { label: t('cancel') },
    { label: t('delete'), primary: true, onClick: async () => { await client.deleteChat(chat.id); deleted(); } },
  ]);
  return section(t('chat.deleteChat'),
    <p>{[t(client.config.bccSelf ? 'chat.deleteEverywhere' : 'chat.deleteHere'), consequence].filter(Boolean).join(' ')}</p>,
    <div class="row"><button class="danger" onClick={confirm}>{t('chat.deleteChat')}</button></div>);
}

/** Like Delta Chat's "Clear chat": deletes the messages for this profile and keeps the chat. */
export function clearChatSection(client: DcClient, chat: Chat) {
  const confirm = () => textDialog(t('chat.clearTitle'), t('chat.deleteUndo'), [
    { label: t('cancel') },
    { label: t('chat.clear'), primary: true, onClick: () => client.clearChat(chat.id) },
  ]);
  return section(t('chat.clear'),
    <p>{[t(client.config.bccSelf ? 'chat.clearEverywhere' : 'chat.clearHere'), chat.type === 'self' ? '' : t('chat.clearOthersKeep')].filter(Boolean).join(' ')}</p>,
    <div class="row"><button onClick={confirm}>{t('chat.clear')}</button></div>);
}

/** The data and callbacks every view gets. */
export const viewProps = {
  client: { type: Object as PropType<DcClient>, required: true },
  rev: { type: Object as PropType<Rev>, required: true },
  close: { type: Function as PropType<() => void>, required: true },
} as const;
