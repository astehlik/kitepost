// Delta Chat's "Add second device" over the relay's iroh relay; the iroh module is large, so it is only loaded when needed.

import { BACKUP_VERSION } from './backup-export';
import { fetchWasm } from '../wasm';

type TransferModule = typeof import('../wasm/postmaennche_transfer.js');
let mod: Promise<TransferModule> | undefined;

function load(): Promise<TransferModule> {
  mod ??= import('../wasm/postmaennche_transfer.js').then(async m => {
    const url = new URL('../wasm/postmaennche_transfer_bg.wasm', import.meta.url);
    await m.default({ module_or_path: fetchWasm(url, 'postmaennche_transfer_bg.wasm') });
    return m;
  });
  return mod;
}

const aborted = (signal: AbortSignal) =>
  new Promise<void>(resolve => {
    if (signal.aborted) resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

/**
 * Downloads the backup offered by the QR code and passes it to `importBackup`. The other
 * device only reports success if the import succeeded.
 */
export async function receiveBackup(
  qr: string,
  dialUrl: string | undefined,
  progress: (received: number, total: number) => void,
  importBackup: (backup: Blob) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  const m = await load();
  const cancel = aborted(signal);
  const chunks: Uint8Array[] = [];
  let failure: unknown;
  await m.receive_backup(
    qr,
    dialUrl,
    (chunk: Uint8Array, received: number, total: number) => {
      chunks.push(chunk);
      progress(received, total);
    },
    async () => {
      try {
        await importBackup(new Blob(chunks as BlobPart[]));
        return true;
      } catch (e) {
        failure = e;
        return false;
      }
    },
    cancel,
  );
  if (failure) throw failure;
}

/**
 * Offers `backup` to Delta Chat's "Add as second device" through the iroh relay at `relayUrl`,
 * dialed at `dialUrl` if given.
 * `onQr` gets the code for the other device; resolves once it confirmed the transfer.
 */
export async function provideBackup(
  relayUrl: string,
  dialUrl: string | undefined,
  backup: Blob,
  onQr: (qr: string) => void,
  progress: (sent: number, total: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const m = await load();
  const cancel = aborted(signal);
  await m.provide_backup(
    relayUrl,
    dialUrl,
    BACKUP_VERSION,
    backup.size,
    onQr,
    async (offset: number, length: number) => new Uint8Array(await backup.slice(offset, offset + length).arrayBuffer()),
    progress,
    cancel,
  );
}
