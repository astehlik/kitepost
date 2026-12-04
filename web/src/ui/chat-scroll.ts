const NEAR_END = 40;

export type ChatScroll = ReturnType<typeof chatScroll>;

/** Holds the message list at its end, or at a centered message, until the user scrolls, also while media loads. */
export function chatScroll(list: HTMLElement) {
  let follow: Element | 'end' | undefined = 'end';
  let expected = NaN;
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END;

  function apply() {
    if (follow === 'end') list.scrollTop = list.scrollHeight;
    else if (follow) {
      const at = follow.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      list.scrollTop += at.top + at.height / 2 - box.top - list.clientHeight / 2;
    }
    expected = list.scrollTop;
  }

  // Only scrolling by the user changes what the list follows; the scroll events of apply() land on `expected`.
  list.addEventListener('scroll', () => {
    if (Math.abs(list.scrollTop - expected) >= 1) follow = atEnd() ? 'end' : undefined;
  });
  const resized = new ResizeObserver(apply);
  resized.observe(list);

  return {
    apply,
    observe: (node: Element) => resized.observe(node),
    unobserve: (node: Element) => resized.unobserve(node),
    stop: () => resized.disconnect(),
    center(node: Element) {
      follow = node;
      apply();
    },
    toEnd() {
      follow = 'end';
      apply();
    },
  };
}
