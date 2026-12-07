import { defineComponent, onMounted, ref, type PropType, type VNode } from 'vue';
import { t } from '../../i18n';

/** A row clicks, toggles a checkbox, or, with neither, only shows; `extra` follows it, e.g. a remove button. */
export interface ListRow {
  key: string;
  name: string;
  sub?: string;
  badge: VNode;
  onClick?: (ev: MouseEvent) => void;
  checked?: boolean;
  onCheck?: (on: boolean) => void;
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
    autofocus: Boolean,
    hideSearch: Boolean,
    /** Called with the list once it is mounted, e.g. to add a context menu. */
    withList: Function as PropType<(list: HTMLElement) => void>,
  },
  setup(props) {
    const query = ref('');
    const list = ref<HTMLElement>();
    onMounted(() => props.withList?.(list.value!));
    const item = (r: ListRow) => {
      const content = [
        r.badge,
        <div class="item">
          <strong>{r.name}</strong>
          {r.sub ? <small>{r.sub}</small> : null}
        </div>,
      ];
      const check = r.onCheck;
      return (
        <li key={r.key} {...r.attrs}>
          {check ? (
            <label>
              <input
                type="checkbox"
                checked={r.checked}
                onChange={(ev: Event) => check((ev.target as HTMLInputElement).checked)}
              />
              {content}
            </label>
          ) : r.onClick ? (
            <button type="button" onClick={r.onClick}>
              {content}
            </button>
          ) : (
            <div>{content}</div>
          )}
          {r.extra ?? null}
        </li>
      );
    };
    return () => {
      const q = query.value.trim().toLowerCase();
      const rows = props.rows.filter(r => !q || r.name.toLowerCase().includes(q) || !!r.sub?.toLowerCase().includes(q));
      return (
        <>
          {props.hideSearch ? null : (
            <div class="search">
              <input
                type="search"
                placeholder={props.label}
                aria-label={props.label}
                value={query.value}
                autofocus={props.autofocus}
                onInput={(ev: Event) => {
                  query.value = (ev.target as HTMLInputElement).value;
                }}
              />
            </div>
          )}
          <ul class={`chatlist contacts ${props.listClass ?? ''}`.trim()} ref={list}>
            {(q ? [] : (props.lead ?? [])).map(item)}
            {rows.map(item)}
            {rows.length ? null : (
              <li key="empty" class="empty">
                {q ? t('contacts.noMatch') : props.empty}
              </li>
            )}
          </ul>
        </>
      );
    };
  },
});
