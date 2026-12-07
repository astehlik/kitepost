const NEAR_END = 40;
const ANCHOR_MARGIN = 16;

export interface JumpState {
  visible: boolean;
  /** Messages that arrived while the list was away from its end. */
  unseen: number;
}

export type ChatScroll = ReturnType<typeof chatScroll>;

/** Holds the message list at its end, or at `anchor` until the user scrolls, also while media loads. */
export function chatScroll(list: HTMLElement, anchor: Element | undefined, onState: (state: JumpState) => void) {
  let follow: Element | 'end' | undefined = anchor ?? 'end';
  let centered = false;
  let unseen = 0;
  let expected = NaN;
  let size = '';
  const measure = () => `${list.clientHeight} ${list.scrollHeight}`;
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END;

  function update() {
    const end = atEnd();
    if (end) unseen = 0;
    onState({ visible: !end, unseen });
  }

  function apply() {
    if (follow === 'end') list.scrollTop = list.scrollHeight;
    else if (follow) {
      const at = follow.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      list.scrollTop += centered
        ? at.top + at.height / 2 - box.top - list.clientHeight / 2
        : at.top - box.top - ANCHOR_MARGIN;
    }
    expected = list.scrollTop;
    size = measure();
    update();
  }

  // Only scrolling by the user changes what the list follows; the scroll events of apply() land on `expected`.
  list.addEventListener('scroll', () => {
    // The list resized after apply(), e.g. twice in one frame while the composer grows: not the user.
    if (follow && measure() !== size) return apply();
    if (Math.abs(list.scrollTop - expected) >= 1) follow = atEnd() ? 'end' : undefined;
    update();
  });
  const resized = new ResizeObserver(apply);
  resized.observe(list);
  for (const child of list.children) resized.observe(child);
  const children = new MutationObserver(records => {
    for (const r of records) {
      for (const n of r.addedNodes) if (n instanceof Element) resized.observe(n);
      for (const n of r.removedNodes) if (n instanceof Element) resized.unobserve(n);
    }
  });
  children.observe(list, { childList: true });

  return {
    atEnd,
    stop() {
      resized.disconnect();
      children.disconnect();
    },
    center(node: Element) {
      follow = node;
      centered = true;
      apply();
    },
    /** Stops holding `node` in place, before it is removed. */
    release(node: Element | undefined) {
      if (node && follow === node) follow = atEnd() ? 'end' : undefined;
    },
    toEnd() {
      follow = 'end';
      apply();
    },
    /** Keeps the messages in view in place while older ones are added above them; call the result after the redraw. */
    keepPosition(): () => void {
      // While following the end or an anchor, apply() holds the position already.
      if (follow) return () => undefined;
      const top = list.getBoundingClientRect().top;
      const ref = [...list.querySelectorAll(':scope > [data-id]')].find(c => c.getBoundingClientRect().bottom > top);
      if (!ref) return () => undefined;
      const before = ref.getBoundingClientRect().top;
      return () => {
        list.scrollTop += ref.getBoundingClientRect().top - before;
        expected = list.scrollTop;
        size = measure();
        update();
      };
    },
    arrived(n: number) {
      if (follow !== 'end') unseen += n;
      apply();
    },
  };
}
