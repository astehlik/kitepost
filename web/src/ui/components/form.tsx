import { type VNode, type VNodeChild } from 'vue';
import { Icon } from './Icon';

export const section = (title: string, ...content: VNodeChild[]) => <section><h3>{title}</h3>{content}</section>;

export const field = (label: string, input: VNode, hint?: string) =>
  <label class="field"><span>{label}</span>{input}{hint ? <small>{hint}</small> : null}</label>;

/** A large button with an icon and a short explanation, as on the setup page. */
export const actionCard = (d: string, title: string, text: string, onClick: () => void) =>
  <button type="button" class="way-option" onClick={onClick}>
    <span class="way-icon"><Icon d={d} /></span>
    <span class="way-text"><strong>{title}</strong><small>{text}</small></span>
    <Icon d="m9 6 6 6-6 6" />
  </button>;
