import { createApp, h, markRaw, nextTick, shallowRef, type Component } from 'vue';
import { root } from './lib/dom';
import { OverlayHost } from './overlays/host';

const page = shallowRef<{ component: Component; props: Record<string, unknown>; key: number }>();
let mounted = false;

/** Replaces the page, an onboarding screen or the main view, with `component`; resolves once it is drawn. */
export function showPage(component: Component, props: Record<string, unknown> = {}): Promise<void> {
  page.value = { component: markRaw(component), props, key: (page.value?.key ?? 0) + 1 };
  if (!mounted) {
    mounted = true;
    // Mounted with the first page, so the loading notice in index.html stays until then.
    createApp({
      render: () => {
        const { component, props, key } = page.value!;
        // Keyed like the page, so that the overlays of a page close with it.
        return h(OverlayHost, { key, page: true }, { default: () => h(component, props) });
      },
    }).mount(root());
  }
  return nextTick();
}
