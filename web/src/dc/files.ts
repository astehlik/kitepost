import type { Store } from '../store';
import type { AttachmentData } from '../wasm';
import { fromBase64, toBase64 } from './base64';
import type { MediaInfo } from './media-headers';
import { mediaSize } from './media-size';
import type { Attachment, Message, NewAttachment } from './types';
import { isVcard, parseVcard } from './vcard';
import webxdcApps from 'virtual:webxdc-apps';
import { isWebxdc, matchApp, webxdcName } from './webxdc';
import { inflateStream } from './zip';

const FILES = 'file/';

/** An attachment of a backup, read from it only when it is stored. */
export type BackupAttachment = MediaInfo & {
  filename: string;
  mime: string;
  width?: number;
  height?: number;
  read(): Promise<Uint8Array>;
};

type Unstored = NewAttachment | BackupAttachment;

/** A message as received, imported or stored before attachments had their own records. */
export type NewMessage = Omit<Message, 'attachments'> & { attachments: (Attachment | Unstored)[] };

export const isNew = (a: Attachment | Unstored): a is Unstored => !('file' in a);

/** Stores the bytes of `a` in their own record and returns what the message keeps of it. */
export async function storeAttachment(store: Store, a: Unstored, measure = true): Promise<Attachment> {
  const data = 'read' in a ? await a.read() : fromBase64(a.data_b64);
  const file = crypto.randomUUID();
  await store.putBytes(FILES + file, data);
  const size =
    a.width && a.height ? { width: a.width, height: a.height } : measure ? await mediaSize(data, a.mime) : undefined;
  return {
    file,
    filename: a.filename,
    mime: a.mime,
    size: data.length,
    ...size,
    voice: a.voice || undefined,
    duration: a.duration || undefined,
    card: isVcard(a) ? cardOf(data) : undefined,
    webxdc: isWebxdc(a.filename) ? await describeWebxdc(data, a.filename) : undefined,
  };
}

/** What lists show of a webxdc archive, so that they need not read it. */
export async function describeWebxdc(data: Uint8Array, filename: string): Promise<Attachment['webxdc']> {
  const app = await matchApp(data, webxdcApps, inflateStream);
  return { name: await webxdcName(data, filename, inflateStream), app: app?.dir };
}

/** `measure` false leaves sizes to the chat, which records them when it shows the media. */
export async function storeAttachments(store: Store, m: NewMessage, measure = true): Promise<Message> {
  const attachments: Attachment[] = [];
  for (const a of m.attachments) attachments.push(isNew(a) ? await storeAttachment(store, a, measure) : a);
  return { ...m, attachments };
}

function cardOf(data: Uint8Array) {
  try {
    return parseVcard(new TextDecoder().decode(data))[0];
  } catch {
    return undefined;
  }
}

export const readFile = (store: Store, a: Attachment) => store.getBytes(FILES + a.file);

export async function attachmentData(store: Store, a: Attachment): Promise<AttachmentData> {
  const data = await readFile(store, a);
  if (!data) throw new Error(`missing file: ${a.filename}`);
  return { filename: a.filename, mime: a.mime, data_b64: toBase64(data), size: a.size };
}

/** Deletes the files of `dropped` that no message in `kept` refers to any more. */
export async function deleteUnused(store: Store, dropped: Attachment[], kept: Iterable<Message[]>) {
  if (!dropped.length) return;
  const used = usedFiles(kept);
  for (const a of dropped) if (!used.has(a.file)) await store.delete(FILES + a.file);
}

/** Deletes files that no message refers to, e.g. after an interrupted deletion. */
export async function deleteOrphans(store: Store, kept: Iterable<Message[]>) {
  const used = usedFiles(kept);
  for (const id of await store.keys(FILES)) if (!used.has(id.slice(FILES.length))) await store.delete(id);
}

function usedFiles(kept: Iterable<Message[]>): Set<string> {
  const used = new Set<string>();
  for (const list of kept) for (const m of list) for (const a of m.attachments) used.add(a.file);
  return used;
}
