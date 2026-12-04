import { defineComponent, onMounted, onUpdated, ref, type PropType } from 'vue';
import type { Message } from '../../dc/types';
import { t } from '../../i18n';
import { whileBusy } from '../dom';
import { STATE_ICONS } from '../icons';

export function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
}

export function IconButton({ d, label, onClick }: { d: string; label: string; onClick: (ev: MouseEvent) => void }) {
  return <button type="button" title={label} aria-label={label} onClick={onClick}><Icon d={d} /></button>;
}

/** The state of an own message as an icon whose label says what it means. */
export function StateMark({ state }: { state: Exclude<Message['state'], 'received'> }) {
  const label = t(`mark.${state}`);
  return <span class="state" data-state={state} role="img" aria-label={label} title={label}><Icon d={STATE_ICONS[state]} /></span>;
}

export function MetaMark({ d, label }: { d: string; label: string }) {
  return <span class="mark" role="img" aria-label={label} title={label}><Icon d={d} /></span>;
}

/** A click handler that keeps its button busy while `job` runs and reports failures. */
export const busyClick = (job: () => Promise<unknown>, report: (e: unknown) => void) => (ev: MouseEvent) =>
  void whileBusy(ev.currentTarget as HTMLButtonElement, job).catch(report);

/** Shows a node built outside Vue, e.g. an avatar of the rest of the app. */
export const DomNode = defineComponent({
  props: { node: { type: Object as PropType<Node>, required: true } },
  setup(props) {
    const el = ref<HTMLElement>();
    const put = () => el.value?.replaceChildren(props.node);
    onMounted(put);
    onUpdated(put);
    return () => <span class="slot" ref={el} />;
  },
});
