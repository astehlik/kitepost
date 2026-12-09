const blocked = new Set<string>();
const waiting = new Map<string, (() => void)[]>();

if (typeof document !== 'undefined')
  document.addEventListener('securitypolicyviolation', ev => {
    let host;
    try {
      host = new URL(ev.blockedURI).host;
    } catch {
      return;
    }
    blocked.add(host);
    for (const resolve of waiting.get(host) ?? []) resolve();
    waiting.delete(host);
  });

/**
 * Whether the page's CSP refused a connection to `host` (with port, like `URL.host`). Browsers
 * report the violation and the failed connection in separate tasks, in no fixed order.
 */
export const blockedByCsp = (host: string) =>
  new Promise<boolean>(resolve => setTimeout(() => resolve(blocked.has(host)), 100));

/** Resolves once the page's CSP refuses a connection to `host`. */
export function whenBlockedByCsp(host: string) {
  return new Promise<void>(resolve => {
    if (blocked.has(host)) return resolve();
    waiting.set(host, [...(waiting.get(host) ?? []), resolve]);
  });
}
