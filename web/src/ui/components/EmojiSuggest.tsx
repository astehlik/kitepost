import { defineComponent, onMounted, onUpdated, ref, shallowRef, type PropType } from 'vue';
import { insertAtCursor } from '../lib/dom';
import { loadEmojis, searchEmojis, type Emoji } from '../lib/emoji';
import { completionQuery, trailingSmiley } from '../lib/emoji-text';

const MIRRORED = [
  'box-sizing',
  'width',
  'padding-left',
  'padding-right',
  'border-left-width',
  'border-right-width',
  'border-style',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'font-feature-settings',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'text-transform',
  'text-indent',
  'tab-size',
];

/** Left edge of the character at `index`, relative to `input`: a textarea reports no caret coordinates, so a copy is measured. */
function charLeft(input: HTMLTextAreaElement, index: number): number {
  const style = getComputedStyle(input);
  const mirror = document.createElement('div');
  for (const prop of MIRRORED) mirror.style.setProperty(prop, style.getPropertyValue(prop));
  Object.assign(mirror.style, {
    position: 'absolute',
    top: '0',
    left: '-9999px',
    visibility: 'hidden',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  });
  const marker = document.createElement('span');
  marker.textContent = input.value[index] ?? '.';
  mirror.append(input.value.slice(0, index), marker);
  document.body.append(mirror);
  const left = marker.offsetLeft;
  mirror.remove();
  return left - input.scrollLeft;
}

/**
 * Suggests emojis while typing `:query` in `input`: arrow keys choose, Enter or Tab insert, Escape closes.
 * Replaces smileys like `:)` once a space or line break follows.
 */
export const EmojiSuggest = defineComponent({
  props: { input: { type: Function as PropType<() => HTMLTextAreaElement>, required: true } },
  setup(props) {
    const matches = shallowRef<Emoji[]>([]);
    const active = ref(0);
    const list = ref<HTMLElement>();
    let start = -1;

    const hide = () => {
      matches.value = [];
    };
    const pick = (e: Emoji) => {
      insertAtCursor(props.input(), e.unicode, start);
      hide();
    };
    // Above the colon, within the input's width; a list wider than the input starts at its left edge.
    onUpdated(() => {
      const el = list.value;
      if (!el || !matches.value.length) return;
      const input = props.input();
      const emoji = el.querySelector<HTMLElement>('.emoji');
      // offsetLeft and offsetWidth are rounded, which pushed the list past the input's edge.
      const parent = el.offsetParent ?? document.body;
      const box = input.getBoundingClientRect();
      const inputLeft = box.left - parent.getBoundingClientRect().left - parent.clientLeft;
      const x = inputLeft + charLeft(input, start) - (emoji?.offsetLeft ?? 0);
      const max = inputLeft + box.width - el.getBoundingClientRect().width;
      el.style.left = `${Math.max(inputLeft, Math.min(x, max))}px`;
    });

    onMounted(() => {
      const input = props.input();
      input.addEventListener('input', async ev => {
        const typed = ev instanceof InputEvent ? ev.inputType : '';
        if (typed === 'insertLineBreak' || (typed === 'insertText' && /^\s$/.test((ev as InputEvent).data ?? ''))) {
          const end = input.selectionStart - 1;
          const smiley = trailingSmiley(input.value.slice(0, end));
          if (smiley) input.setRangeText(smiley.emoji, smiley.from, end, 'preserve');
        }
        const query = completionQuery(input.value.slice(0, input.selectionStart));
        if (!query) return hide();
        start = input.selectionStart - query.length - 1;
        const { emojis } = await loadEmojis();
        active.value = 0;
        matches.value = searchEmojis(emojis, query, 8);
      });
      input.addEventListener('keydown', ev => {
        const n = matches.value.length;
        if (!n) return;
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          active.value = (active.value + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n;
        } else if (ev.key === 'Enter' || ev.key === 'Tab') {
          pick(matches.value[active.value]);
        } else if (ev.key === 'Escape') {
          hide();
        } else {
          return;
        }
        ev.preventDefault();
        ev.stopImmediatePropagation();
      });
      input.addEventListener('blur', () => setTimeout(hide, 100));
    });

    return () => (
      <ul class="emoji-suggest" role="listbox" hidden={!matches.value.length} ref={list}>
        {matches.value.map((e, i) => (
          <li
            role="option"
            class={i === active.value ? 'active' : ''}
            aria-selected={i === active.value}
            onPointerdown={(ev: PointerEvent) => {
              ev.preventDefault();
              pick(e);
            }}
          >
            <span class="emoji">{e.unicode}</span>
            <span>{e.shortcodes[0] ? `:${e.shortcodes[0]}:` : e.label}</span>
          </li>
        ))}
      </ul>
    );
  },
});
