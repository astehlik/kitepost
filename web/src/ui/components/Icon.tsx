import type { Message } from '../../dc/types';
import { t } from '../../i18n';
import { STATE_ICONS } from '../icons';

export function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
}

export function IconButton({ d, label, onClick, class: cls }: { d: string; label: string; onClick: (ev: MouseEvent) => void; class?: string }) {
  return <button type="button" class={cls} title={label} aria-label={label} onClick={onClick}><Icon d={d} /></button>;
}
// Vue would otherwise add the `class` attribute a second time.
IconButton.inheritAttrs = false;

/** The state of an own message as an icon whose label says what it means. */
export function StateMark({ state }: { state: Exclude<Message['state'], 'received'> }) {
  const label = t(`mark.${state}`);
  return <span class="state" data-state={state} role="img" aria-label={label} title={label}><Icon d={STATE_ICONS[state]} /></span>;
}

export function MetaMark({ d, label }: { d: string; label: string }) {
  return <span class="mark" role="img" aria-label={label} title={label}><Icon d={d} /></span>;
}
