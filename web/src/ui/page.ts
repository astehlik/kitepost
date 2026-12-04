import { createApp, h, markRaw, nextTick, shallowRef, type Component } from 'vue';
import { root } from './lib/dom';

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
        return h(component, { key, ...props });
      },
    }).mount(root());
  }
  return nextTick();
}
