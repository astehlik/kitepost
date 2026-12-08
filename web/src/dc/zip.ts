/** A file in a zip archive, as its central directory lists it. */
export interface ZipEntry {
  name: string;
  size: number;
  method: number;
  compressedSize: number;
  offset: number;
}

/** Inflates raw deflate data and fails once the output would exceed `maxSize`. */
export type Inflate = (data: Uint8Array, maxSize: number) => Promise<Uint8Array>;

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** The files of a zip archive without Zip64, encryption or methods other than stored and deflate. */
export function zipEntries(zip: Uint8Array): ZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip archive');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const names = new TextDecoder('utf-8', { fatal: true });
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || view.getUint32(at, true) !== CENTRAL) throw new Error('broken zip directory');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = names.decode(zip.subarray(at + 46, at + 46 + nameLength));
    const entry = {
      name,
      method,
      compressedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    };
    if (flags & 1 || (method !== 0 && method !== 8)) throw new Error(`unsupported zip entry: ${name}`);
    if (!name.endsWith('/')) entries.push(entry);
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/** The content of `entry`, which must have the size the directory gives. */
export async function zipRead(zip: Uint8Array, entry: ZipEntry, inflate: Inflate): Promise<Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  if (view.getUint32(entry.offset, true) !== LOCAL) throw new Error(`broken zip entry: ${entry.name}`);
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const raw = zip.subarray(start, start + entry.compressedSize);
  const data = entry.method === 0 ? raw : await inflate(raw, entry.size);
  if (data.length !== entry.size) throw new Error(`wrong size of zip entry: ${entry.name}`);
  return data;
}

/** Inflate with the browser's DecompressionStream. */
export const inflateStream: Inflate = async (data, maxSize) => {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const out = new Uint8Array(maxSize);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out.subarray(0, length);
    if (length + value.length > maxSize) {
      await reader.cancel();
      throw new Error('zip entry larger than stated');
    }
    out.set(value, length);
    length += value.length;
  }
};
