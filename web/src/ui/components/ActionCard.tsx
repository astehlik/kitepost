import { Icon } from './Icon';

/** A large button with an icon and a short explanation, as on the setup page. */
export function ActionCard(props: { icon: string; title: string; text: string; onClick: () => void }) {
  return (
    <button type="button" class="way-option" onClick={props.onClick}>
      <span class="way-icon">
        <Icon d={props.icon} />
      </span>
      <span class="way-text">
        <strong>{props.title}</strong>
        <small>{props.text}</small>
      </span>
      <Icon d="m9 6 6 6-6 6" />
    </button>
  );
}
