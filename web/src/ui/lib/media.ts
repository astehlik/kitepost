import { t } from '../../i18n';
import { isVcard, parseVcard, type VcardContact } from '../../dc/vcard';
import type { AttachmentData } from '../../wasm';

const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const INLINE_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/ogg']);

const playableVideo = (mime: string) => INLINE_VIDEO_TYPES.has(mime) && document.createElement('video').canPlayType(mime) !== '';

export const mediaKind = (mime: string) => INLINE_IMAGE_TYPES.has(mime) ? 'image' : playableVideo(mime) ? 'video' : undefined;

export function vcardOf(a: AttachmentData): VcardContact | undefined {
  if (!isVcard(a)) return undefined;
  try {
    return parseVcard(new TextDecoder().decode(Uint8Array.from(atob(a.data_b64), c => c.charCodeAt(0))))[0];
  } catch {
    return undefined;
  }
}

/** Like core's summary of a vCard: the contact's name. */
export function attachmentSummary(a: AttachmentData | undefined): string {
  if (!a) return '';
  const card = vcardOf(a);
  return card ? `👤 ${card.name || card.addr}` : a.filename;
}

export function attachmentKind(mime: string): string {
  if (/^text\/(x-)?vcard$/i.test(mime)) return t('notify.contact');
  const kind = mime.split('/')[0];
  return t(kind === 'image' ? 'notify.image' : kind === 'video' ? 'notify.video' : kind === 'audio' ? 'notify.audio' : 'notify.file');
}

export const mediaFiles = new WeakMap<Element, { blob: Blob; name: string }>();
