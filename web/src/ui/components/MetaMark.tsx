import { Icon } from './Icon';

export function MetaMark({ d, label }: { d: string; label: string }) {
  return (
    <span class="mark" role="img" aria-label={label} title={label}>
      <Icon d={d} />
    </span>
  );
}
