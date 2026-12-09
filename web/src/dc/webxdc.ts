import { zipEntries, zipRead, type Inflate } from './zip';

/** An app Postmännche ships unpacked, see `web/webxdc/apps.json`. */
export interface WebxdcApp {
  /** Its directory in the build, e.g. `webxdc/poll-1.0.2/`. */
  dir: string;
  name: string;
  /** The original archive, which a new instance sends, and its SRI hash. */
  xdc: string;
  integrity: string;
  icon?: string;
  /** Name, size and SHA-256 in hex of every file in the archive. */
  files: [name: string, size: number, sha256: string][];
}

/** A status update as core stores and sends it, see `StatusUpdateItem` in core src/webxdc.rs. */
export interface StatusUpdate {
  payload: unknown;
  info?: string;
  href?: string;
  document?: string;
  summary?: string;
  uid?: string;
  notify?: Record<string, string>;
}

/** Core's limit for the updates of one message (STATUS_UPDATE_SIZE_MAX), also the limit of one update. */
export const MAX_UPDATE_SIZE = 100 * 1024;

export const isWebxdc = (filename: string) => filename.endsWith('.xdc');

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Like core's get_webxdc_self_addr(): the same on every device of the profile, different per instance. */
export const webxdcSelfAddr = (fingerprint: string, instanceMid: string) => sha256Hex(`${fingerprint}-${instanceMid}`);

/** The app among `apps` with exactly the files of `zip`; the archive's own bytes may differ. */
export async function matchApp(zip: Uint8Array, apps: WebxdcApp[], inflate: Inflate): Promise<WebxdcApp | undefined> {
  let entries;
  try {
    entries = zipEntries(zip);
  } catch {
    return undefined;
  }
  const listing = (files: [string, number][]) =>
    files
      .map(([name, size]) => `${name}\0${size}`)
      .sort()
      .join('\n');
  const listed = listing(entries.map(e => [e.name, e.size]));
  // Sizes are compared before anything is inflated, which also bounds what inflating may produce.
  for (const app of apps.filter(a => listing(a.files.map(([name, size]) => [name, size])) === listed)) {
    const want = new Map(app.files.map(([name, , hash]) => [name, hash]));
    let same = true;
    for (const e of entries) {
      const data = await zipRead(zip, e, inflate).catch(() => undefined);
      if (!data || (await sha256Hex(data)) !== want.get(e.name)) {
        same = false;
        break;
      }
    }
    if (same) return app;
  }
  return undefined;
}

/** The name core shows for an archive: the manifest's `name`, else the file name. */
export async function webxdcName(zip: Uint8Array, filename: string, inflate: Inflate): Promise<string> {
  try {
    const manifest = zipEntries(zip).find(e => e.name === 'manifest.toml');
    if (!manifest || manifest.size > 64 * 1024) return filename;
    const toml = new TextDecoder().decode(await zipRead(zip, manifest, inflate));
    const m = /^name\s*=\s*(?:"((?:[^"\\\n]|\\.)*)"|'([^'\n]*)')/m.exec(toml);
    const name = m?.[1]?.replace(/\\(.)/g, '$1') ?? m?.[2];
    return name?.trim() || filename;
  } catch {
    return filename;
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** One update from the wire or an app, with only the fields core knows; undefined if it is not an object. */
export function statusUpdate(v: unknown): StatusUpdate | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const notify =
    o.notify && typeof o.notify === 'object' && !Array.isArray(o.notify)
      ? Object.fromEntries(Object.entries(o.notify).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : undefined;
  const update: StatusUpdate = { payload: o.payload ?? null };
  for (const key of ['info', 'href', 'document', 'summary', 'uid'] as const) {
    const value = str(o[key]);
    if (value !== undefined) update[key] = value;
  }
  if (notify) update.notify = notify;
  return update;
}

/** The updates of a `status-update.json`, `{"updates": [...]}`. */
export function parseStatusUpdates(json: string): StatusUpdate[] {
  try {
    const { updates } = JSON.parse(json) as { updates?: unknown };
    return Array.isArray(updates) ? updates.map(statusUpdate).filter(u => !!u) : [];
  } catch {
    return [];
  }
}
