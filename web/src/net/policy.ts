/** The relays a bridge connects to; an empty list allows every public host. */
export interface BridgePolicy {
  hosts: string[];
}

/** Like `hostAllowed()` in `bridge/server.mjs`; without a known policy every host passes. */
export function relayAllowed(policy: BridgePolicy | undefined, host: string) {
  if (!policy?.hosts.length) return true;
  host = host.toLowerCase();
  return policy.hosts.some(a => (a.startsWith('*.') ? host.endsWith(a.slice(1)) : host === a));
}

/** The hosts a relay can be chosen from, or undefined when any host or pattern is allowed. */
export const fixedRelays = (policy: BridgePolicy | undefined) =>
  policy?.hosts.length && policy.hosts.every(h => !h.startsWith('*.')) ? policy.hosts : undefined;

export function policyUrl(bridgeUrl: string, base: string) {
  const url = new URL(bridgeUrl, base);
  url.protocol = url.protocol === 'wss:' ? 'https:' : url.protocol === 'ws:' ? 'http:' : url.protocol;
  url.search = '';
  url.pathname = url.pathname.replace(/\/?$/, '/policy');
  return url.href;
}

/** The `api` of `bridge/server.mjs` that this client needs from a bridge on the user's computer. */
export const LOCAL_BRIDGE_API = 1;

/** Whether a bridge answers right now and is new enough, without the cache of `bridgePolicy()`. */
export function bridgeAnswers(bridgeUrl: string, base = location.href): Promise<'ok' | 'old' | 'down'> {
  return Promise.resolve()
    .then(() => fetch(policyUrl(bridgeUrl, base), { cache: 'no-store' }))
    .then(async res => {
      if (!res.ok) return 'down';
      const api = ((await res.json()) as { api?: unknown }).api;
      return typeof api === 'number' && api >= LOCAL_BRIDGE_API ? 'ok' : 'old';
    })
    .catch(() => 'down' as const);
}

const cache = new Map<string, Promise<BridgePolicy | undefined>>();

/** Undefined for bridges without the endpoint (older versions) or that cannot be reached. */
export function bridgePolicy(bridgeUrl: string, base = location.href) {
  const url = policyUrl(bridgeUrl, base);
  let policy = cache.get(url);
  if (!policy) {
    policy = fetch(url, { cache: 'no-store' })
      .then(async res => {
        if (!res.ok) return undefined;
        const body: unknown = await res.json();
        const hosts = (body as { hosts?: unknown }).hosts;
        return Array.isArray(hosts) && hosts.every(h => typeof h === 'string') ? { hosts } : undefined;
      })
      .catch(() => undefined);
    cache.set(url, policy);
    // A bridge that did not answer, e.g. a local one not started yet, is asked again next time.
    void policy.then(p => {
      if (!p) cache.delete(url);
    });
  }
  return policy;
}
