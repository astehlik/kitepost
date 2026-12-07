import { popover } from './popover';
import type { Overlays } from './host';
import { Icon } from '../components/Icon';

/** Calls `show` on a right-click or, on touch screens, a long press on an item of `list`. */
export function listenForItemMenu(list: HTMLElement, selector: string, show: (item: HTMLElement, at: DOMRect) => void) {
  const itemOf = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>(selector);
  let press: { timer: number; x: number; y: number } | undefined;
  let longPressed = false;
  const cancel = () => {
    if (press) clearTimeout(press.timer);
    press = undefined;
  };
  list.addEventListener('contextmenu', ev => {
    const item = itemOf(ev.target);
    if (!item) return;
    ev.preventDefault();
    if (!press && !longPressed) show(item, new DOMRect(ev.clientX, ev.clientY, 0, 0));
  });
  list.addEventListener('pointerdown', ev => {
    longPressed = false;
    const item = itemOf(ev.target);
    if (ev.pointerType !== 'touch' || !item) return;
    const timer = window.setTimeout(() => {
      press = undefined;
      longPressed = true;
      show(item, new DOMRect(ev.clientX, ev.clientY, 0, 0));
    }, 500);
    press = { timer, x: ev.clientX, y: ev.clientY };
  });
  list.addEventListener('pointermove', ev => {
    if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancel();
  });
  list.addEventListener('pointerup', cancel);
  list.addEventListener('pointercancel', cancel);
  list.addEventListener(
    'click',
    ev => {
      if (!longPressed) return;
      ev.preventDefault();
      ev.stopPropagation();
      longPressed = false;
    },
    true,
  );
}

export type MenuItem = [label: string, d: string, run: () => unknown];

/** A menu at `at`, or below `anchor`; `focus` puts the focus on its first item, e.g. when opened by keyboard. */
export function showMenu(
  ov: Overlays,
  anchor: HTMLElement,
  items: (MenuItem | null)[],
  o: { at?: DOMRect; focus?: boolean } = {},
) {
  const close = popover(
    ov,
    anchor,
    () => (
      <div class="menu" role="menu">
        {items.map(i =>
          i ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                i[2]();
              }}
            >
              <Icon d={i[1]} />
              <span>{i[0]}</span>
            </button>
          ) : null,
        )}
      </div>
    ),
    { at: o.at, focus: o.focus ? 'button' : undefined },
  );
}
