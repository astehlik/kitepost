import { toBase64 } from './dc/base64';
import { t } from './i18n';

/** Dispatched on window when the server delivered a file that differs from the build. */
export const INTEGRITY_EVENT = 'postmaennche:integrity';

/** A file was blocked because it differs from the build, not because of the network. */
export class IntegrityError extends Error {
  constructor() {
    super(t('integrity.blocked'));
  }
}

/**
 * Whether the server now delivers something other than `integrity` at `url`. Browsers report a
 * failed integrity check like a network error, so a failed load is checked this way.
 */
export async function differs(url: string, integrity: string): Promise<boolean> {
  try {
    // no-store also bypasses the service worker.
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return false;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.arrayBuffer()));
    return `sha256-${toBase64(digest)}` !== integrity;
  } catch {
    return false;
  }
}

export function reportIntegrityFailure() {
  window.dispatchEvent(new Event(INTEGRITY_EVENT));
}

/** The hashes the import map in index.html gives for the chunks, by absolute URL. */
export function chunkIntegrity(): Map<string, string> {
  const map = document.querySelector('script[type=importmap]')?.textContent;
  if (!map) return new Map();
  const { integrity = {} } = JSON.parse(map) as { integrity?: Record<string, string> };
  return new Map(Object.entries(integrity).map(([path, hash]) => [new URL(path, document.baseURI).href, hash]));
}
