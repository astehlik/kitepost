import { createApp, type VNodeChild } from 'vue';

/** Opens Vue-rendered content above `anchor` (or `at`) and closes it on Escape, outside clicks or when `close` is called. */
export function popover(anchor: HTMLElement, render: () => VNodeChild, o: { at?: DOMRect; focus?: string } = {}): () => void {
  const rect = o.at ?? anchor.getBoundingClientRect();
  const box = document.createElement('div');
  box.className = 'popover';
  const app = createApp({ render });
  app.mount(box);
  box.style.bottom = `${window.innerHeight - rect.top + 6}px`;
  const close = () => {
    app.unmount();
    box.remove();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', escape, true);
  };
  const outside = (ev: Event) => { if (!box.contains(ev.target as Node) && ev.target !== anchor) close(); };
  const escape = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', escape, true);
  document.body.append(box);
  box.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(box.offsetWidth + 8, 340)))}px`;
  if (box.getBoundingClientRect().top < 8) {
    box.style.bottom = '';
    box.style.top = `${Math.min(rect.bottom + 6, window.innerHeight - box.offsetHeight - 8)}px`;
  }
  if (o.focus) box.querySelector<HTMLElement>(o.focus)?.focus();
  return close;
}
