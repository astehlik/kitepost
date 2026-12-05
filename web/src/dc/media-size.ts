export type Size = { width: number; height: number };

const TIMEOUT = 5000;

/** The displayed size of an image or video, as the browser orients it; undefined for other files. */
export function mediaSize(data: Uint8Array, mime: string): Promise<Size | undefined> {
  const kind = mime.split('/')[0];
  if (kind !== 'image' && kind !== 'video') return Promise.resolve(undefined);
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  return new Promise<Size | undefined>(resolve => {
    const done = (size?: Size) => {
      clearTimeout(timer);
      resolve(size && size.width > 0 && size.height > 0 ? size : undefined);
    };
    const timer = setTimeout(done, TIMEOUT);
    if (kind === 'image') {
      const img = new Image();
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => done();
      img.src = url;
    } else {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.onloadedmetadata = () => done({ width: video.videoWidth, height: video.videoHeight });
      video.onerror = () => done();
      video.src = url;
    }
  }).finally(() => URL.revokeObjectURL(url));
}
