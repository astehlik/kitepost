import { t } from '../../i18n';
import type { AttachmentData } from '../../wasm';
import type { MediaInfo } from '../../dc/media-headers';
import { blobToBase64 } from './encoding';

/** AAC first, which every Delta Chat app plays; then Opus, where Ogg is a type core knows. */
const TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'];

const EXTENSIONS: Record<string, string> = { 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/webm': 'webm' };

export interface Recording {
  /** `performance.now()` when the recording started. */
  startedAt: number;
  stop(): Promise<AttachmentData & MediaInfo>;
  cancel(): void;
}

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export async function record(): Promise<Recording> {
  if (!canRecord()) throw new Error(t('voice.unsupported'));
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
    throw new Error(t('call.noMicrophone'));
  });
  const release = () => stream.getTracks().forEach(track => track.stop());
  const type = TYPES.find(x => MediaRecorder.isTypeSupported(x));
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 });
  } catch (e) {
    release();
    throw e;
  }
  const chunks: Blob[] = [];
  recorder.ondataavailable = ev => chunks.push(ev.data);
  const stopped = new Promise<void>(resolve => (recorder.onstop = () => resolve()));
  recorder.start();
  const startedAt = performance.now();
  return {
    startedAt,
    async stop() {
      const duration = Math.round(performance.now() - startedAt);
      recorder.stop();
      await stopped;
      release();
      const mime = (recorder.mimeType || type || 'audio/webm').split(';')[0].trim();
      const blob = new Blob(chunks, { type: mime });
      return {
        filename: `voice-message.${EXTENSIONS[mime] ?? 'webm'}`,
        mime,
        data_b64: await blobToBase64(blob),
        voice: true,
        duration,
      };
    },
    cancel() {
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}
