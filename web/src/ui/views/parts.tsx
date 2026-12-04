import { createApp, defineComponent, onMounted, ref, type Component, type PropType, type VNode, type VNodeChild } from 'vue';
import type { DcClient } from '../../dc/client';
import type { Chat } from '../../dc/types';
import { t } from '../../i18n';
import { Icon } from '../chat/bits';
import { dialog, h } from '../dom';
import { ICONS } from '../icons';
import { avatarFromFile, avatarHue, busyClick, errorDialog, formatFingerprint } from '../widgets';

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

export const section = (title: string, ...content: VNodeChild[]) => <section><h3>{title}</h3>{content}</section>;

export const field = (label: string, input: VNode, hint?: string) =>
  <label class="field"><span>{label}</span>{input}{hint ? <small>{hint}</small> : null}</label>;

export const iconButton = (d: string, label: string, onClick: (ev: MouseEvent) => void) =>
  <button type="button" class="icon-button" title={label} aria-label={label} onClick={onClick}><Icon d={d} /></button>;

/** A large button with an icon and a short explanation, as on the setup page. */
export const actionCard = (d: string, title: string, text: string, onClick: () => void) =>
  <button type="button" class="way-option" onClick={onClick}>
    <span class="way-icon"><Icon d={d} /></span>
    <span class="way-text"><strong>{title}</strong><small>{text}</small></span>
    <Icon d="m9 6 6 6-6 6" />
  </button>;

/** Letter avatar with a stable color per `hueKey`, like Delta Chat's; `icon` avatars take their color from the stylesheet. */
export function Avatar({ name, hueKey, image, icon }: { name: string; hueKey: string; image?: string; icon?: string }) {
  return <span class={icon ? 'avatar action' : 'avatar'} aria-hidden="true" style={icon ? undefined : { background: `hsl(${avatarHue(hueKey)} 42% 42%)` }}>
    {image ? <img src={image} alt="" /> : icon ? <Icon d={icon} /> : <span>{([...name.trim()][0] ?? '?').toUpperCase()}</span>}
  </span>;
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

/** A row clicks or, without `onClick`, only shows; `extra` follows it, e.g. a remove button. */
export interface ListRow {
  key: string;
  name: string;
  sub?: string;
  badge: VNode;
  onClick?: () => void;
  extra?: VNode | null;
  attrs?: Record<string, string>;
}

/** A search field over a list of contacts or chats, filtering by name and address; `lead` rows show only without a query. */
export const SearchList = defineComponent({
  props: {
    label: { type: String, required: true },
    rows: { type: Array as PropType<ListRow[]>, required: true },
    lead: Array as PropType<ListRow[]>,
    empty: { type: String, required: true },
    listClass: String,
    /** Called with the list once it is mounted, e.g. to add a context menu. */
    withList: Function as PropType<(list: HTMLElement) => void>,
  },
  setup(props) {
    const query = ref('');
    const list = ref<HTMLElement>();
    onMounted(() => props.withList?.(list.value!));
    const item = (r: ListRow) => {
      const content = [r.badge, <div class="item"><strong>{r.name}</strong>{r.sub ? <small>{r.sub}</small> : null}</div>];
      return <li key={r.key} {...r.attrs}>
        {r.onClick ? <button type="button" onClick={r.onClick}>{content}</button> : <div>{content}</div>}
        {r.extra ?? null}
      </li>;
    };
    return () => {
      const q = query.value.trim().toLowerCase();
      const rows = props.rows.filter(r => !q || r.name.toLowerCase().includes(q) || !!r.sub?.toLowerCase().includes(q));
      return <>
        <div class="search">
          <input type="search" placeholder={props.label} aria-label={props.label} value={query.value}
            onInput={(ev: Event) => { query.value = (ev.target as HTMLInputElement).value; }} />
        </div>
        <ul class={`chatlist contacts ${props.listClass ?? ''}`.trim()} ref={list}>
          {(q ? [] : props.lead ?? []).map(item)}
          {rows.map(item)}
          {rows.length ? null : <li key="empty" class="empty">{q ? t('contacts.noMatch') : props.empty}</li>}
        </ul>
      </>;
    };
  },
});

export function fingerprintRows(client: DcClient, fp: string) {
  const row = (name: string, fp: string) => [<strong>{name}</strong>, <code>{formatFingerprint(fp)}</code>];
  return <div class="fingerprints">{row(client.config.displayName || t('me'), client.config.fingerprint)}{row(client.contactName(fp), fp)}</div>;
}

export function deleteChatSection(client: DcClient, chat: Chat, consequence: string, deleted: () => void) {
  const confirm = () => dialog(t('chat.deleteTitle'), h('p', {}, t('chat.deleteUndo')), [
    { label: t('cancel') },
    { label: t('delete'), primary: true, onClick: async () => { await client.deleteChat(chat.id); deleted(); } },
  ]);
  return section(t('chat.deleteChat'),
    <p>{[t(client.config.bccSelf ? 'chat.deleteEverywhere' : 'chat.deleteHere'), consequence].filter(Boolean).join(' ')}</p>,
    <div class="row"><button class="danger" onClick={confirm}>{t('chat.deleteChat')}</button></div>);
}

/** Like Delta Chat's "Clear chat": deletes the messages for this profile and keeps the chat. */
export function clearChatSection(client: DcClient, chat: Chat) {
  const confirm = () => dialog(t('chat.clearTitle'), h('p', {}, t('chat.deleteUndo')), [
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
