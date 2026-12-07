import { defineComponent, onBeforeUnmount, onMounted, ref, type PropType, type VNodeChild } from 'vue';
import type { Overlays } from './host';

const Popover = defineComponent({
  props: {
    anchor: { type: Object as PropType<HTMLElement>, required: true },
    at: Object as PropType<DOMRect>,
    focus: String,
    content: { type: Function as PropType<() => VNodeChild>, required: true },
    close: { type: Function as PropType<() => void>, required: true },
  },
  setup(props) {
    const box = ref<HTMLElement>();
    const outside = (ev: Event) => {
      if (!box.value?.contains(ev.target as Node) && ev.target !== props.anchor) props.close();
    };
    const escape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        props.close();
      }
    };
    onMounted(() => {
      const el = box.value!;
      const rect = props.at ?? props.anchor.getBoundingClientRect();
      el.style.bottom = `${window.innerHeight - rect.top + 6}px`;
      el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(el.offsetWidth + 8, 340)))}px`;
      if (el.getBoundingClientRect().top < 8) {
        el.style.bottom = '';
        el.style.top = `${Math.min(rect.bottom + 6, window.innerHeight - el.offsetHeight - 8)}px`;
      }
      if (props.focus) el.querySelector<HTMLElement>(props.focus)?.focus();
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', escape, true);
    });
    onBeforeUnmount(() => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    });
    return () => (
      <div ref={box} class="popover">
        {props.content()}
      </div>
    );
  },
});

/** Opens `render` above `anchor` (or `at`) until Escape, an outside click, `close()` or its owner goes. */
export function popover(
  ov: Overlays,
  anchor: HTMLElement,
  render: () => VNodeChild,
  o: { at?: DOMRect; focus?: string } = {},
): () => void {
  const close = ov.show(() => (
    <Popover anchor={anchor} at={o.at} focus={o.focus} content={render} close={() => close()} />
  ));
  return close;
}
