export const root = () => document.getElementById('app')!;

/** Disables `button` and marks it busy while `job` runs; clicks meanwhile are ignored. */
export async function whileBusy<T>(button: HTMLButtonElement, job: () => Promise<T>): Promise<T | undefined> {
  if (button.getAttribute('aria-busy') === 'true') return undefined;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    return await job();
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

/** Inserts `text` at the cursor of `input`, replacing `from`..cursor. */
export function insertAtCursor(input: HTMLTextAreaElement, text: string, from = input.selectionStart) {
  const end = input.selectionEnd;
  input.setRangeText(text, from, end, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

/** Inserts an SVG that our own WASM generated from a fixed template. */
export function trustedSvg(svg: string): Element {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg' || root.querySelector('script,foreignObject')) throw new Error('bad svg');
  return document.importNode(root, true);
}

export const inputValue = (ev: Event) => (ev.target as HTMLInputElement).value;

export const selectAll = (ev: FocusEvent) => (ev.target as HTMLInputElement).select();

const nearObservers = new WeakMap<
  Element,
  { observer: IntersectionObserver; callbacks: WeakMap<Element, () => void> }
>();

/** Calls `cb` once `el` comes within a screen height of the visible part of its scrolling ancestor `scroller`. */
export function whenNear(el: Element, scroller: Element, cb: () => void) {
  let near = nearObservers.get(scroller);
  if (!near) {
    const callbacks = new WeakMap<Element, () => void>();
    const observer = new IntersectionObserver(
      entries => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          observer.unobserve(e.target);
          callbacks.get(e.target)?.();
          callbacks.delete(e.target);
        }
      },
      { root: scroller, rootMargin: '100% 0px' },
    );
    near = { observer, callbacks };
    nearObservers.set(scroller, near);
  }
  near.callbacks.set(el, cb);
  near.observer.observe(el);
}
