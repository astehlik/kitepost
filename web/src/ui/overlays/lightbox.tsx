import { nextTick, ref } from 'vue';
import { t } from '../../i18n';
import { showModal } from './dialog';
import type { Overlays } from './host';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { ICONS } from '../icons';
import { mediaFiles } from '../lib/media';

/** Shows the image or video of `opener` large, with the other images and videos of the chat a step away. */
export function lightbox(ov: Overlays, opener: HTMLElement) {
  const items = [...(opener.closest('.messages') ?? document).querySelectorAll<HTMLElement>('.attachment .media')];
  let index = Math.max(0, items.indexOf(opener));
  let showing = 0;
  // An own URL, because a redrawn message revokes those of its old node.
  const shown = ref<{ url: string; name: string; video: boolean }>();
  const video = ref<HTMLVideoElement>();
  const step = (d: number) => items.length > 1 && void show(index + d);
  async function show(i: number) {
    index = (i + items.length) % items.length;
    const file = mediaFiles.get(items[index]);
    if (!file) return;
    const current = ++showing;
    const blob = await file.load();
    if (current !== showing || !dlg.open) return;
    video.value?.pause();
    if (shown.value) URL.revokeObjectURL(shown.value.url);
    shown.value = blob && { url: URL.createObjectURL(blob), name: file.name, video: file.video };
    void nextTick(() => {
      if (shown.value?.video) video.value?.play().catch(() => undefined);
      else video.value?.load();
    });
  }
  const dlg = showModal(
    ov,
    {
      class: 'lightbox',
      label: t('image.title'),
      onClose: () => {
        video.value?.pause();
        if (shown.value) URL.revokeObjectURL(shown.value.url);
        opener.focus();
      },
      onShown: el => {
        el.addEventListener('click', ev => {
          if (ev.target === el) dlg.close();
        });
        el.addEventListener('keydown', ev => {
          if (ev.target === video.value) return;
          if (ev.key === 'ArrowLeft') step(-1);
          else if (ev.key === 'ArrowRight') step(1);
        });
        el.querySelector<HTMLElement>('.close')?.focus();
      },
    },
    () => {
      const f = shown.value;
      return [
        <div class="bar">
          <span class="name">{f?.name}</span>
          <a
            class="icon-button"
            href={f?.url}
            download={f?.name}
            title={t('image.download')}
            aria-label={t('image.download')}
          >
            <Icon d={ICONS.download} />
          </a>
          <IconButton class="icon-button close" d={ICONS.close} label={t('close')} onClick={() => dlg.close()} />
        </div>,
        items.length > 1 ? (
          <IconButton class="icon-button prev" d={ICONS.back} label={t('image.previous')} onClick={() => step(-1)} />
        ) : null,
        <img alt={f?.name ?? ''} src={f && !f.video ? f.url : undefined} hidden={!f || f.video} />,
        <video ref={video} controls playsinline src={f?.video ? f.url : undefined} hidden={!f?.video} />,
        items.length > 1 ? (
          <IconButton class="icon-button next" d={ICONS.forward} label={t('image.next')} onClick={() => step(1)} />
        ) : null,
      ];
    },
  );
  void show(index);
}
