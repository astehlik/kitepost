import { t } from '../../i18n';
import { ref } from 'vue';
import { showModal, type Modal } from './dialog';
import type { Overlays } from './host';

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
declare const BarcodeDetector: { new (opts: { formats: string[] }): Detector } | undefined;

async function decoder(): Promise<(canvas: HTMLCanvasElement) => Promise<string | undefined>> {
  if (typeof BarcodeDetector !== 'undefined') {
    const d = new BarcodeDetector({ formats: ['qr_code'] });
    return async canvas => (await d.detect(canvas))[0]?.rawValue;
  }
  const { default: jsQR } = await import('jsqr');
  return async canvas => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data;
  };
}

/** Scans a QR code with the camera; the text field accepts a pasted code instead. */
export function scanQr(
  ov: Overlays,
  title: string,
  hint: string,
  accept: (text: string) => boolean,
): Promise<string | undefined> {
  return new Promise(resolve => {
    const video = ref<HTMLVideoElement>();
    const canvas = ref<HTMLCanvasElement>();
    const status = ref(t('scanner.starting'));
    let stream: MediaStream | undefined;
    let done = false;
    let dlg: Modal | undefined;
    const finish = (text: string | undefined) => {
      if (done) return;
      done = true;
      stream?.getTracks().forEach(t => t.stop());
      dlg?.close();
      resolve(text);
    };
    const check = (text: string | undefined) => {
      if (!text) return;
      if (accept(text)) finish(text.trim());
      else status.value = t('scanner.wrong');
    };
    dlg = showModal(
      ov,
      { class: 'dialog scanner', onClose: () => finish(undefined), onShown: () => void start() },
      () => [
        <h2>{title}</h2>,
        <p>{hint}</p>,
        <div class="viewfinder">
          <video ref={video} muted playsinline />
        </div>,
        <canvas ref={canvas} hidden />,
        <p class="hint">{status.value}</p>,
        <input
          type="text"
          placeholder={t('scanner.paste')}
          spellcheck="false"
          aria-label={t('scanner.pasteLabel')}
          autofocus
          onInput={(ev: Event) => check((ev.target as HTMLInputElement).value)}
        />,
        <div class="actions">
          <button onClick={() => finish(undefined)}>{t('cancel')}</button>
        </div>,
      ],
    );

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch {
        status.value = t('scanner.noCamera');
        return;
      }
      if (done) return finish(undefined);
      const v = video.value!;
      const c = canvas.value!;
      v.srcObject = stream;
      await v.play();
      status.value = t('scanner.point');
      const decode = await decoder();
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      while (!done) {
        if (v.videoWidth) {
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          ctx.drawImage(v, 0, 0);
          check(await decode(c).catch(() => undefined));
        }
        await new Promise(r => setTimeout(r, 200));
      }
    };
  });
}
