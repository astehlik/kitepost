const NEAR_END = 40;
const ANCHOR_MARGIN = 16;

export type ChatScroll = ReturnType<typeof chatScroll>;

/** Holds the message list at its end, or at `anchor` until the user scrolls, also while media loads. */
export function chatScroll(list: HTMLElement, jump: HTMLButtonElement, count: HTMLElement, anchor?: Element) {
  let follow: Element | 'end' | undefined = anchor ?? 'end';
  let centered = false;
  let unseen = 0;
  let expected = NaN;
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END;

  function update() {
    jump.hidden = atEnd();
    if (jump.hidden) unseen = 0;
    count.hidden = !unseen;
    count.textContent = String(unseen);
  }

  function apply() {
    if (follow === 'end') list.scrollTop = list.scrollHeight;
    else if (follow) {
      const at = follow.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      list.scrollTop += centered ? at.top + at.height / 2 - box.top - list.clientHeight / 2 : at.top - box.top - ANCHOR_MARGIN;
    }
    expected = list.scrollTop;
    update();
  }

  // Only scrolling by the user changes what the list follows; the scroll events of apply() land on `expected`.
  list.addEventListener('scroll', () => {
    if (Math.abs(list.scrollTop - expected) >= 1) follow = atEnd() ? 'end' : undefined;
    update();
  });
  const resized = new ResizeObserver(apply);
  resized.observe(list);

  return {
    atEnd,
    apply,
    observe: (node: Element) => resized.observe(node),
    unobserve: (node: Element) => resized.unobserve(node),
    stop: () => resized.disconnect(),
    center(node: Element) {
      follow = node;
      centered = true;
      apply();
    },
    toEnd() {
      follow = 'end';
      apply();
    },
    arrived(n: number) {
      if (follow !== 'end') unseen += n;
      apply();
    },
  };
}
