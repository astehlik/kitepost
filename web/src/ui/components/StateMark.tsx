import type { Message } from '../../dc/types';
import { t } from '../../i18n';
import { STATE_ICONS } from '../icons';
import { Icon } from './Icon';

/** The state of an own message as an icon whose label says what it means. */
export function StateMark({ state }: { state: Exclude<Message['state'], 'received'> }) {
  const label = t(`mark.${state}`);
  return (
    <span class="state" data-state={state} role="img" aria-label={label} title={label}>
      <Icon d={STATE_ICONS[state]} />
    </span>
  );
}
