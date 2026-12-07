import { Icon } from './Icon';

export function IconButton({
  d,
  label,
  onClick,
  class: cls,
}: {
  d: string;
  label: string;
  onClick: (ev: MouseEvent) => void;
  class?: string;
}) {
  return (
    <button type="button" class={cls} title={label} aria-label={label} onClick={onClick}>
      <Icon d={d} />
    </button>
  );
}
// Vue would otherwise add the `class` attribute a second time.
IconButton.inheritAttrs = false;
