import { t } from '../../i18n';
import type { Attachment } from '../../dc/types';

const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const INLINE_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/ogg']);

const playableVideo = (mime: string) =>
  INLINE_VIDEO_TYPES.has(mime) && document.createElement('video').canPlayType(mime) !== '';

export const mediaKind = (mime: string) =>
  INLINE_IMAGE_TYPES.has(mime) ? 'image' : playableVideo(mime) ? 'video' : undefined;

/** Names core and other mailers give some formats, which `canPlayType()` does not know. */
const AUDIO_ALIASES: Record<string, string> = {
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/mp3': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
};

export function playableAudio(mime: string): boolean {
  const type = mime.toLowerCase();
  return type.startsWith('audio/') && document.createElement('audio').canPlayType(AUDIO_ALIASES[type] ?? type) !== '';
}

/** The name of a webxdc app in the UI's language. */
export function webxdcTitle(webxdc: NonNullable<Attachment['webxdc']>): string {
  return webxdc.app?.startsWith('webxdc/poll-') ? t('webxdc.poll') : webxdc.name;
}

/** Like core's summary of a vCard, a voice message and a webxdc app: the contact's or the app's name. */
export function attachmentSummary(a: Attachment | undefined): string {
  if (!a) return '';
  if (a.card) return `👤 ${a.card.name || a.card.addr}`;
  if (a.voice) return `🎤 ${t('notify.voice')}`;
  return a.webxdc ? `📱 ${webxdcTitle(a.webxdc)}` : a.filename;
}

export function attachmentKind({ mime, voice }: { mime: string; voice?: boolean }): string {
  if (/^text\/(x-)?vcard$/i.test(mime)) return t('notify.contact');
  if (voice) return t('notify.voice');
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
