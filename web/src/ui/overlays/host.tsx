import {
  defineComponent,
  inject,
  onBeforeUnmount,
  provide,
  shallowReactive,
  Teleport,
  type InjectionKey,
  type PropType,
  type VNodeChild,
} from 'vue';

type Entry = { key: number; render: () => VNodeChild; close: () => void };
type Host = { add(e: Entry): void; remove(e: Entry): void };

const HOST: InjectionKey<Host> = Symbol('overlays');
let nextKey = 0;
let pageHost: Host | undefined;

/**
 * Dialogs, popovers and menus of one owner, a component or the page. They render in the Vue tree of
 * the nearest OverlayHost, so they see its provide/inject, and close when their owner goes.
 */
export class Overlays {
  private open = new Set<() => void>();
  private host: () => Host;
  /** False once the owner went; what it opens later is closed at once. */
  alive = true;

  constructor(host: () => Host) {
    this.host = host;
  }

  /** Shows `render` until the returned function is called or the owner goes; `closed` runs once either way. */
  show(render: () => VNodeChild, closed: () => void = () => undefined): () => void {
    if (!this.alive) {
      closed();
      return () => undefined;
    }
    const host = this.host();
    let done = false;
    const entry: Entry = {
      key: nextKey++,
      render,
      close: () => {
        if (done) return;
        done = true;
        this.open.delete(entry.close);
        host.remove(entry);
        closed();
      },
    };
    this.open.add(entry.close);
    host.add(entry);
    return entry.close;
  }

  closeAll() {
    this.alive = false;
    for (const close of [...this.open]) close();
  }
}

/** The overlays of the calling component, closed when it unmounts; call it in setup(). */
export function useOverlays(): Overlays {
  const host = inject(HOST);
  if (!host) throw new Error('useOverlays() outside an OverlayHost');
  const overlays = new Overlays(() => host);
  onBeforeUnmount(() => overlays.closeAll());
  return overlays;
}

/** The overlays of the current page, for code outside components such as the onboarding screens. */
export const pageOverlays = () =>
  new Overlays(() => {
    if (!pageHost) throw new Error('no page is shown');
    return pageHost;
  });

/** One overlay as its own component, so that its state redraws only it. */
const Shown = defineComponent({
  props: { render: { type: Function as PropType<() => VNodeChild>, required: true } },
  setup: props => () => props.render(),
});

/** Renders the overlays opened below it into <body>; `page` makes it the host of pageOverlays(). */
export const OverlayHost = defineComponent({
  props: { page: Boolean },
  setup(props, { slots }) {
    const entries = shallowReactive<Entry[]>([]);
    const host: Host = {
      add: e => {
        entries.push(e);
      },
      remove: e => {
        const i = entries.indexOf(e);
        if (i >= 0) entries.splice(i, 1);
      },
    };
    provide(HOST, host);
    if (props.page) pageHost = host;
    onBeforeUnmount(() => {
      if (pageHost === host) pageHost = undefined;
      for (const e of [...entries]) e.close();
    });
    return () => [
      slots.default?.(),
      <Teleport to="body">
        {entries.map(e => (
          <Shown key={e.key} render={e.render} />
        ))}
      </Teleport>,
    ];
  },
});
