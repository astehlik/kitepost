import { RELAY_CANDIDATES } from '../../dc/autorelay';
import { bridgePolicy, fixedRelays, relayAllowed, type BridgePolicy } from '../../net/policy';

// Relative so the client works under any subdirectory, e.g. /app/ -> /bridge.
export let DEFAULT_RELAY = '';
export let DEFAULT_BRIDGE = '../bridge';
export let HANDOFF_URL = '../join/';
/** "invite": the default relay creates no addresses without an invite (`chatmail-nocreate`). */
export let SIGNUP: 'open' | 'invite' = 'open';
/** The server lets users connect further relays through a bridge on their own computer. */
export let LOCAL_BRIDGE = false;
/** Where `postmaennche-bridge --origin <url>` listens unless told otherwise. */
export const LOCAL_BRIDGE_DEFAULT = 'ws://127.0.0.1:8793/';
/** The relays the default bridge connects to, if it says so. */
export let BRIDGE_POLICY: BridgePolicy | undefined;

export async function loadRuntimeConfig() {
  try {
    const res = await fetch('./config.json', { cache: 'no-store' });
    if (res.ok) {
      const cfg = await res.json();
      if (typeof cfg.bridgeUrl === 'string' && cfg.bridgeUrl) DEFAULT_BRIDGE = cfg.bridgeUrl;
      if (typeof cfg.defaultRelay === 'string' && cfg.defaultRelay) DEFAULT_RELAY = cfg.defaultRelay;
      if (typeof cfg.handoffUrl === 'string') HANDOFF_URL = cfg.handoffUrl;
      if (cfg.signup === 'invite') SIGNUP = 'invite';
      LOCAL_BRIDGE = cfg.localBridge === true;
    }
  } catch {
    // Optional file.
  }
  BRIDGE_POLICY = await bridgePolicy(DEFAULT_BRIDGE);
}

const openForNew = (policy: BridgePolicy | undefined, host: string) =>
  relayAllowed(policy, host) && !(SIGNUP === 'invite' && host === DEFAULT_RELAY);

/** The relays a new address can be chosen from, or undefined when any host can be typed in. */
export const newAddressRelays = (policy = BRIDGE_POLICY) => fixedRelays(policy)?.filter(h => openForNew(policy, h));

/** No relay of the server's bridge takes new addresses, so they go to others through the local bridge. */
export const newAddressViaLocalBridge = (policy = BRIDGE_POLICY) =>
  LOCAL_BRIDGE && newAddressRelays(policy)?.length === 0;

/** The relay suggested for a new address; empty picks one automatically. */
export function newAddressDefault(policy = BRIDGE_POLICY) {
  if (newAddressViaLocalBridge(policy)) return '';
  const fixed = newAddressRelays(policy);
  if (fixed) return fixed.includes(DEFAULT_RELAY) ? DEFAULT_RELAY : (fixed[0] ?? '');
  return openForNew(policy, DEFAULT_RELAY) ? DEFAULT_RELAY : '';
}

export const autoRelayCandidates = (policy = BRIDGE_POLICY) =>
  newAddressViaLocalBridge(policy)
    ? RELAY_CANDIDATES.filter(h => !(SIGNUP === 'invite' && h === DEFAULT_RELAY))
    : RELAY_CANDIDATES.filter(h => openForNew(policy, h));

export const canCreateAddress = () => newAddressRelays()?.length !== 0 || LOCAL_BRIDGE;

export const handoffBase = () => (HANDOFF_URL ? new URL(HANDOFF_URL, location.href).href : '');

export let canHandoff = false;
export const setCanHandoff = (v: boolean) => {
  canHandoff = v;
};
