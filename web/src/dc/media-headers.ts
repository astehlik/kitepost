import type { OutgoingMessage } from '../wasm';

/** What core keeps of audio and video beyond the file: Viewtype::Voice and Param::Duration (ms). */
export interface MediaInfo {
  voice?: boolean;
  duration?: number;
}

const isAudio = (mime: string) => mime.toLowerCase().startsWith('audio/');
const timed = (mime: string) => isAudio(mime) || mime.toLowerCase().startsWith('video/');

/** Like core's mimefactory: Chat-Voice-Message and Chat-Duration. */
export function mediaHeaders(a: { mime: string } & MediaInfo): OutgoingMessage['headers'] {
  if (!timed(a.mime)) return [];
  const headers: OutgoingMessage['headers'] = [];
  if (a.voice && isAudio(a.mime)) headers.push({ name: 'Chat-Voice-Message', value: '1', kind: 'raw' });
  if (a.duration && a.duration > 0)
    headers.push({ name: 'Chat-Duration', value: String(Math.round(a.duration)), kind: 'raw' });
  return headers;
}

/** Like core's mimeparser, which reads both headers only for a message with a single part. */
export function mediaInfo<T extends { mime: string }>(
  attachments: T[],
  headers: Record<string, string | undefined>,
): (T & MediaInfo)[] {
  if (attachments.length !== 1) return attachments;
  const [a] = attachments;
  if (!timed(a.mime)) return attachments;
  const duration = Number.parseInt(headers['chat-duration'] ?? '', 10);
  return [
    {
      ...a,
      voice: (isAudio(a.mime) && headers['chat-voice-message'] !== undefined) || undefined,
      duration: duration > 0 && duration < 24 * 60 * 60 * 1000 ? duration : undefined,
    },
  ];
}
