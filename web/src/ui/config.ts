

// Relative so the client works under any subdirectory, e.g. /app/ -> /bridge.
export let DEFAULT_RELAY = '';
export let DEFAULT_BRIDGE = '../bridge';
export let HANDOFF_URL = '../join/';
export async function loadRuntimeConfig() {
  try {
    const res = await fetch('./config.json', { cache: 'no-store' });
    if (!res.ok) return;
    const cfg = await res.json();
    if (typeof cfg.bridgeUrl === 'string' && cfg.bridgeUrl) DEFAULT_BRIDGE = cfg.bridgeUrl;
    if (typeof cfg.defaultRelay === 'string' && cfg.defaultRelay) DEFAULT_RELAY = cfg.defaultRelay;
    if (typeof cfg.handoffUrl === 'string') HANDOFF_URL = cfg.handoffUrl;
  } catch {
    // Optional file.
  }
}

export const handoffBase = () => (HANDOFF_URL ? new URL(HANDOFF_URL, location.href).href : '');

export let canHandoff = false;
export const setCanHandoff = (v: boolean) => { canHandoff = v; };
