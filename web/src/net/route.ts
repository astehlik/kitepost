import { t } from '../i18n';
import { bridgeAnswers, bridgePolicy, relayAllowed } from './policy';
import { BridgeUnreachable, RelayNotAllowed } from './tlssocket';

/** The bridge on the user's computer is configured but does not answer. */
export class LocalBridgeDown extends Error {
  constructor() {
    super(t('net.localBridgeDown'));
  }
}

/** The bridge on the user's computer answers, but lacks what this client needs. */
export class LocalBridgeTooOld extends Error {
  constructor(url: string) {
    super(t('localBridge.tooOld', { url }));
  }
}

/** The bridges a profile connects through. */
export interface Bridges {
  server: string;
  /** On the user's computer, for the relays that `server` does not connect to. */
  local?: string;
}

/**
 * The URL that the transfer dials for the iroh relay at `relayUrl`: the local bridge forwards it
 * when the server's bridge does not connect to the relay, whose iroh relay the CSP then refuses too.
 */
export async function irohDialUrl({ server, local }: Bridges, relayUrl: string): Promise<string | undefined> {
  const relay = new URL(relayUrl);
  // Core writes the host with a trailing dot, which certificates do not contain.
  relay.hostname = relay.hostname.replace(/\.$/, '');
  if (!local || relayAllowed(await bridgePolicy(server), relay.hostname)) return undefined;
  const state = await bridgeAnswers(local);
  if (state === 'down') throw new LocalBridgeDown();
  if (state === 'old') throw new LocalBridgeTooOld(local);
  const url = new URL(local, location.href);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.search = new URLSearchParams({ url: relay.href }).toString();
  return url.href;
}

/** Connects to `host` through the server's bridge if it allows the relay, otherwise through the local one. */
export async function viaBridge<T>(
  { server, local }: Bridges,
  host: string,
  connect: (bridgeUrl: string) => Promise<T>,
): Promise<T> {
  if (relayAllowed(await bridgePolicy(server), host)) return connect(server);
  if (!local) throw new RelayNotAllowed(host);
  return connect(local).catch(e => {
    throw e instanceof BridgeUnreachable ? new LocalBridgeDown() : e;
  });
}
