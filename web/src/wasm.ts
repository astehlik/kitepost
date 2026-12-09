import init, * as core from './wasm/postmaennche_core.js';
import wasmHashes from 'virtual:wasm-integrity';
import { differs, IntegrityError, reportIntegrityFailure } from './integrity';

export { TlsClient } from './wasm/postmaennche_core.js';

/** Fetches a WebAssembly file of this build; the browser rejects it unless it has the hash it was built with. */
export async function fetchWasm(url: URL, name: string): Promise<Response> {
  const integrity = wasmHashes[name];
  if (!integrity) throw new Error(`no hash for ${name}`);
  try {
    return await fetch(url, { integrity });
  } catch (e) {
    if (!(await differs(url.href, integrity))) throw e;
    reportIntegrityFailure();
    throw new IntegrityError();
  }
}

let ready: Promise<unknown> | undefined;
export function initCore(): Promise<unknown> {
  ready ??= init({
    module_or_path: fetchWasm(
      new URL('./wasm/postmaennche_core_bg.wasm', import.meta.url),
      'postmaennche_core_bg.wasm',
    ),
  });
  return ready;
}

export interface KeyPair {
  secret: string;
  public: string;
  fingerprint: string;
}

export interface KeyInfo {
  addr: string;
  key: string;
  fingerprint: string;
  relays: string[] | null;
  can_encrypt: boolean;
}

export interface Addr {
  name: string;
  addr: string;
}

export interface AttachmentData {
  filename: string;
  mime: string;
  data_b64: string;
  size?: number;
}

export interface ParsedMessage {
  encrypted: boolean;
  decryption_error: string | null;
  signature: string | null;
  intended_recipients: string[];
  symmetric_secret_id: string | null;
  from: Addr;
  recipients: Addr[];
  past_members: Addr[];
  headers: Record<string, string>;
  autocrypt: KeyInfo | null;
  gossip: KeyInfo[];
  text: string;
  quote: string | null;
  is_reaction: boolean;
  attachments: AttachmentData[];
  mdn_for: string[];
  is_sync: boolean;
  sync_json: string | null;
  status_update: string | null;
}

export interface ParseContext {
  self_addrs: string[];
  self_secret_key: string;
  self_public_key: string;
  symmetric_secrets: { id: string; secret: string; expected_signer: string | null }[];
  known_keys: Record<string, string>;
}

export type HeaderKind = 'raw' | 'text' | 'messageid' | 'address';

export interface OutgoingMessage {
  rfc724_mid: string;
  from_addr: string;
  from_name: string;
  self_secret_key: string;
  self_public_key: string;
  to: Addr[];
  subject: string;
  text: string;
  quote?: string;
  sync_json?: string;
  status_update?: string;
  content_disposition?: string;
  headers: { name: string; value: string; kind: HeaderKind }[];
  gossip: { addr: string; key: string }[];
  encryption: { kind: 'none' } | { kind: 'asymmetric'; keys: string[] } | { kind: 'symmetric'; secret: string };
  attach_pubkey: boolean;
  sign: boolean;
  compress: boolean;
  wrap_multipart_mixed?: boolean;
  attachment?: AttachmentData;
  mdn_for?: string[];
  keyupdate?: boolean;
  timestamp: number;
}

export function generateKeypair(addr: string, relays: string[]): KeyPair {
  return JSON.parse(core.generate_keypair(addr, relays.join(','), Math.floor(Date.now() / 1000)));
}

export function importKeypair(secretB64: string, addr: string, relays: string[]): KeyPair {
  return JSON.parse(core.import_keypair(secretB64, addr, relays.join(','), Math.floor(Date.now() / 1000)));
}

export function publicKeyInfo(addr: string, key: string): KeyInfo {
  return JSON.parse(core.public_key_info(addr, key));
}

/** Like core's merge_openpgp_certificates(): `key` merged into the stored `old`, the newest relay list wins. */
export function mergedKeyInfo(addr: string, old: string, key: string): KeyInfo {
  return JSON.parse(core.merged_key_info(addr, old, key));
}

export function normalizeFingerprint(fp: string): string {
  return core.normalize_fingerprint(fp);
}

export function renderMessage(msg: OutgoingMessage): { raw: string; rfc724_mid: string } {
  return JSON.parse(core.render_message(JSON.stringify(msg)));
}

export function parseMessage(raw: Uint8Array, ctx: ParseContext): ParsedMessage {
  return JSON.parse(core.parse_message(raw, JSON.stringify(ctx)));
}

export function qrSvg(text: string): string {
  return core.qr_svg(text);
}
