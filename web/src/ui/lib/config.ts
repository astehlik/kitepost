import { RELAY_CANDIDATES } from '../../dc/autorelay';
import { bridgePolicy, fixedRelays, relayAllowed, type BridgePolicy } from '../../net/policy';
import type { Bridges } from '../../net/route';

/** The server's settings from `config.json`. */
export interface RuntimeConfig {
  bridgeUrl: string;
  /** Suggested for new addresses. */
  defaultRelay: string;
  /** Empty when the server offers no handoff. */
  handoffUrl: string;
  /** "invite": the default relay creates no addresses without an invite (`chatmail-nocreate`). */
  signup: 'open' | 'invite';
  /** The server lets users connect further relays through a bridge on their own computer. */
  localBridge: boolean;
}

const DEFAULTS: RuntimeConfig = {
  // Relative so the client works under any subdirectory, e.g. /app/ -> /bridge.
  bridgeUrl: '../bridge',
  defaultRelay: '',
  handoffUrl: '../join/',
  signup: 'open',
  localBridge: false,
};

export let runtime: Readonly<RuntimeConfig> = Object.freeze({ ...DEFAULTS });

/** Where `postmaennche-bridge --origin <url>` listens unless told otherwise. */
export const LOCAL_BRIDGE_DEFAULT = 'ws://127.0.0.1:8793/';

/** The bridges a profile goes through and the relays they reach. */
/**
 * Which addresses the setup asked for: the server's own relay, the other relays its bridge reaches,
 * other relays through the bridge on this computer, or every relay through that bridge.
 */
export type AddressScope = 'own' | 'supported' | 'other' | 'all';

export class Connection {
  constructor(
    readonly bridges: Bridges,
    /** The relays `bridges.server` connects to. */
    readonly serverPolicy: BridgePolicy | undefined,
    /** Unset when the setup did not ask, then every reachable relay is offered. */
    readonly scope?: AddressScope,
  ) {}

  static async of(bridges: Bridges) {
    return new Connection(bridges, await bridgePolicy(bridges.server));
  }

  /** The same server bridge with another bridge on this computer, or none. */
  withLocal(local: string | undefined) {
    return new Connection({ server: this.bridges.server, local }, this.serverPolicy, this.scope);
  }

  withScope(scope: AddressScope | undefined, local: string | undefined) {
    return new Connection({ server: this.bridges.server, local }, this.serverPolicy, scope);
  }

  /** With a bridge on this computer every relay is reachable, so its hosts are empty. */
  get policy(): BridgePolicy | undefined {
    return this.bridges.local ? { hosts: [] } : this.serverPolicy;
  }

  /** The relays of the server's bridge other than the server's own. */
  get otherServerRelays() {
    return (this.serverPolicy?.hosts ?? []).filter(h => h !== runtime.defaultRelay);
  }

  /** The relays the chosen scope names; undefined when it allows any relay. */
  get scopeRelays(): string[] | undefined {
    if (this.scope === 'own') return [runtime.defaultRelay];
    if (this.scope === 'supported') return this.otherServerRelays;
    return fixedRelays(this.policy);
  }

  /** Signing in is not limited to the scope: an existing address works wherever the bridges reach. */
  reachesAnyRelay() {
    return !this.policy?.hosts.length;
  }

  reaches(host: string) {
    return relayAllowed(this.policy, host);
  }

  private inScope(host: string) {
    if (this.scope === 'other') return !this.serverPolicy?.hosts.includes(host);
    return this.scopeRelays?.includes(host) ?? true;
  }

  private openForNew(host: string) {
    return this.reaches(host) && this.inScope(host) && !(runtime.signup === 'invite' && host === runtime.defaultRelay);
  }

  /** The relays a new address can be chosen from, or undefined when any host can be typed in. */
  newAddressRelays() {
    return this.scopeRelays?.filter(h => this.openForNew(h));
  }

  /** No relay of the server's bridge takes new addresses, so they go to others through the local bridge. */
  newAddressViaLocalBridge() {
    return !this.scope && runtime.localBridge && this.newAddressRelays()?.length === 0;
  }

  /** The relay suggested for a new address; empty picks one automatically. */
  newAddressDefault() {
    if (this.newAddressViaLocalBridge()) return '';
    const fixed = this.newAddressRelays();
    const relay = runtime.defaultRelay;
    if (fixed) return fixed.includes(relay) ? relay : (fixed[0] ?? '');
    return this.openForNew(relay) ? relay : '';
  }

  autoRelayCandidates() {
    return this.newAddressViaLocalBridge()
      ? RELAY_CANDIDATES.filter(h => !(runtime.signup === 'invite' && h === runtime.defaultRelay))
      : RELAY_CANDIDATES.filter(h => this.openForNew(h));
  }

  canCreateAddress() {
    return this.newAddressRelays()?.length !== 0 || (!this.scope && runtime.localBridge);
  }
}

/** The server's own bridge, without a bridge on this computer. */
export let serverConnection = new Connection({ server: DEFAULTS.bridgeUrl }, undefined);

export async function loadRuntimeConfig() {
  try {
    const res = await fetch('./config.json', { cache: 'no-store' });
    if (res.ok) runtime = Object.freeze(parse((await res.json()) as Record<string, unknown>));
  } catch {
    // Optional file.
  }
  serverConnection = await Connection.of({ server: runtime.bridgeUrl });
}

function parse(cfg: Record<string, unknown>): RuntimeConfig {
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return {
    bridgeUrl: text(cfg.bridgeUrl) || DEFAULTS.bridgeUrl,
    defaultRelay: text(cfg.defaultRelay) || DEFAULTS.defaultRelay,
    handoffUrl: text(cfg.handoffUrl) ?? DEFAULTS.handoffUrl,
    signup: cfg.signup === 'invite' ? 'invite' : 'open',
    localBridge: cfg.localBridge === true,
  };
}

export const handoffBase = () => (runtime.handoffUrl ? new URL(runtime.handoffUrl, location.href).href : '');

export let canHandoff = false;
export const setCanHandoff = (v: boolean) => {
  canHandoff = v;
};
