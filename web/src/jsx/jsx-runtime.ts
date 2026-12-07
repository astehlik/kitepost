import { Fragment, h, isVNode, type Component, type VNode } from 'vue';

/**
 * Like vue/jsx-runtime, but children of a component become its default slot function: Vue warns
 * about plain values there in development builds.
 */
export function jsx(
  type: string | Component | typeof Fragment,
  props: Record<string, unknown>,
  key?: string | number,
): VNode {
  const { children, ...rest } = props;
  if (key !== undefined) rest.key = key;
  if (children === undefined || typeof type === 'string' || type === Fragment)
    return h(type as string, rest, children as never);
  const slots =
    typeof children === 'function'
      ? { default: children }
      : typeof children === 'object' && children !== null && !Array.isArray(children) && !isVNode(children)
        ? children
        : { default: () => children };
  return h(type as Component, rest, slots as never);
}

export { Fragment, jsx as jsxs, jsx as jsxDEV };
