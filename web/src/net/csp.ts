const blocked = new Set<string>();

if (typeof document !== 'undefined')
  document.addEventListener('securitypolicyviolation', ev => {
    let host;
    try {
      host = new URL(ev.blockedURI).host;
    } catch {
      return;
    }
    blocked.add(host);
  });

/**
 * Whether the page's CSP refused a connection to `host` (with port, like `URL.host`). Browsers
 * report the violation and the failed connection in separate tasks, in no fixed order.
 */
export const blockedByCsp = (host: string) =>
  new Promise<boolean>(resolve => setTimeout(() => resolve(blocked.has(host)), 100));
