import type { VNodeChild } from 'vue';
import { Icon } from './Icon';

let cards = 0;

/**
 * A card with an icon and a short explanation, as on the setup page. Its only button is the arrow,
 * stretched over the whole card in CSS; `more` lies above it and can hold controls of its own.
 */
export function ActionCard(props: {
  icon: string;
  title: string;
  text: string;
  onClick: () => void;
  more?: VNodeChild;
}) {
  const id = `action-card-${++cards}`;
  return (
    <div class="way-option">
      <span class="way-icon">
        <Icon d={props.icon} />
      </span>
      <span class="way-text">
        <strong id={`${id}-title`}>{props.title}</strong>
        <small id={`${id}-text`}>{props.text}</small>
        {props.more ? <span class="way-more">{props.more}</span> : null}
      </span>
      <button
        type="button"
        class="way-go"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        onClick={props.onClick}
      >
        <Icon d="m9 6 6 6-6 6" />
      </button>
    </div>
  );
}

// Declared, so that Vue does not also put `onClick` on the card around `more`.
ActionCard.props = ['icon', 'title', 'text', 'onClick', 'more'];
