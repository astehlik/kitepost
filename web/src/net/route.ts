import { t } from '../i18n';
import { bridgePolicy, relayAllowed } from './policy';
import { BridgeUnreachable, RelayNotAllowed } from './tlssocket';

/** The bridge on the user's computer is configured but does not answer. */
export class LocalBridgeDown extends Error {
  constructor() {
    super(t('net.localBridgeDown'));
  }
}

/** The bridges a profile connects through. */
export interface Bridges {
  server: string;
  /** On the user's computer, for the relays that `server` does not connect to. */
  local?: string;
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
