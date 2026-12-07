import { t } from '../../i18n';
import type { Attachment } from '../../dc/types';

const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const INLINE_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/ogg']);

const playableVideo = (mime: string) =>
  INLINE_VIDEO_TYPES.has(mime) && document.createElement('video').canPlayType(mime) !== '';

export const mediaKind = (mime: string) =>
  INLINE_IMAGE_TYPES.has(mime) ? 'image' : playableVideo(mime) ? 'video' : undefined;

/** Like core's summary of a vCard: the contact's name. */
export function attachmentSummary(a: Attachment | undefined): string {
  if (!a) return '';
  return a.card ? `👤 ${a.card.name || a.card.addr}` : a.filename;
}

export function attachmentKind(mime: string): string {
  if (/^text\/(x-)?vcard$/i.test(mime)) return t('notify.contact');
  const kind = mime.split('/')[0];
  return t(
    kind === 'image'
      ? 'notify.image'
      : kind === 'video'
        ? 'notify.video'
        : kind === 'audio'
          ? 'notify.audio'
          : 'notify.file',
  );
}

/** The media of the chat's attachment buttons, for the lightbox. */
export const mediaFiles = new WeakMap<Element, { name: string; video: boolean; load(): Promise<Blob | undefined> }>();
