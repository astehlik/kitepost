import type { DcClient } from '../dc/client';
import type { Chat, Message } from '../dc/types';
import { t } from '../i18n';
import { isVcard, parseVcard, type VcardContact } from '../dc/vcard';
import type { AttachmentData } from '../wasm';
import { nextTick, ref } from 'vue';
import { blobToBase64, dialog, popover, showModal, whileBusy } from './dom';
import { EmojiPicker } from './components/EmojiPicker';
import { Icon, IconButton } from './components/Icon';
import { sendErrorKind } from './send-error';
import { ICONS } from './icons';

const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const INLINE_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/ogg']);
const playableVideo = (mime: string) => INLINE_VIDEO_TYPES.has(mime) && document.createElement('video').canPlayType(mime) !== '';

export const root = () => document.getElementById('app')!;

export const mediaKind = (mime: string) => INLINE_IMAGE_TYPES.has(mime) ? 'image' : playableVideo(mime) ? 'video' : undefined;

export const authorName = (client: DcClient, from: string) => from === 'self' ? t('me') : client.contactName(from);

/** The chat of the message that `m` is a saved copy of. */
export function originChat(client: DcClient, m: Message): Chat | undefined {
  const orig = client.originalOf(m);
  return orig && client.chats.get(orig.chatId);
}

export function randomAlnum(n: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const out: string[] = [];
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < 252 && out.length < n) out.push(alphabet[b % 36]);
    }
  }
  return out.join('');
}

export function errorDialog(e: unknown) {
  const raw = e instanceof Error ? e.message : String(e);
  const kind = sendErrorKind(raw);
  dialog(t('error.title'), () => [<p>{kind ? t(`sendError.${kind}`) : raw}</p>, kind ? <p class="error-detail">{raw}</p> : null],
    [{ label: t('ok'), primary: true }]);
}

/** A click handler that keeps its button busy while `job` runs and reports failures. */
export const busyClick = (job: () => Promise<unknown>) => (ev: Event) =>
  void whileBusy(ev.currentTarget as HTMLButtonElement, job).catch(errorDialog);

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export function openReactions(anchor: HTMLElement, react: (emoji: string) => void) {
  const more = ref(false);
  const choose = (emoji: string) => { close(); react(emoji); };
  const close = popover(anchor, () => more.value ? <EmojiPicker onPick={choose} /> : <div class="quick-reactions">
    {QUICK_REACTIONS.map(e => <button type="button" class="emoji" onClick={() => choose(e)}>{e}</button>)}
    <button type="button" class="emoji more" title={t('emoji.more')} aria-label={t('emoji.more')} onClick={() => { more.value = true; }}>＋</button>
  </div>);
}

/** Calls `show` on a right-click or, on touch screens, a long press on an item of `list`. */
export function listenForItemMenu(list: HTMLElement, selector: string, show: (item: HTMLElement, at: DOMRect) => void) {
  const itemOf = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>(selector);
  let press: { timer: number; x: number; y: number } | undefined;
  let longPressed = false;
  const cancel = () => {
    if (press) clearTimeout(press.timer);
    press = undefined;
  };
  list.addEventListener('contextmenu', ev => {
    const item = itemOf(ev.target);
    if (!item) return;
    ev.preventDefault();
    if (!press && !longPressed) show(item, new DOMRect(ev.clientX, ev.clientY, 0, 0));
  });
  list.addEventListener('pointerdown', ev => {
    longPressed = false;
    const item = itemOf(ev.target);
    if (ev.pointerType !== 'touch' || !item) return;
    const timer = window.setTimeout(() => {
      press = undefined;
      longPressed = true;
      show(item, new DOMRect(ev.clientX, ev.clientY, 0, 0));
    }, 500);
    press = { timer, x: ev.clientX, y: ev.clientY };
  });
  list.addEventListener('pointermove', ev => {
    if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancel();
  });
  list.addEventListener('pointerup', cancel);
  list.addEventListener('pointercancel', cancel);
  list.addEventListener('click', ev => {
    if (!longPressed) return;
    ev.preventDefault();
    ev.stopPropagation();
    longPressed = false;
  }, true);
}

export type MenuItem = [label: string, d: string, run: () => unknown];

/** A menu at `at`, or below `anchor`; `focus` puts the focus on its first item, e.g. when opened by keyboard. */
export function showMenu(anchor: HTMLElement, items: (MenuItem | null)[], o: { at?: DOMRect; focus?: boolean } = {}) {
  const close = popover(anchor, () => <div class="menu" role="menu">
    {items.map(i => i ? <button type="button" role="menuitem" onClick={() => { close(); i[2](); }}><Icon d={i[1]} /><span>{i[0]}</span></button> : null)}
  </div>, { at: o.at, focus: o.focus ? 'button' : undefined });
}

const NOTIFY_LATER = 'kitepost-notify-later';

export function notificationState(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

export async function askNotifications() {
  await Notification.requestPermission();
  window.dispatchEvent(new Event('notify-permission'));
}

/** Whether to offer notifications: the browser has not asked yet and the user did not postpone it. */
export const notifyAsk = () => notificationState() === 'default' && !notifyLater();

function notifyLater(): boolean {
  try {
    return localStorage.getItem(NOTIFY_LATER) === '1';
  } catch {
    return false;
  }
}

export function setNotifyLater() {
  try {
    localStorage.setItem(NOTIFY_LATER, '1');
  } catch {
    // Storage can be blocked; the bar then returns on the next load.
  }
}

export const chatAvatarKey = (client: DcClient, chat: Chat) =>
  chat.type === 'self' ? 'self' : (chat.type === 'single' ? client.contacts.get(chat.contact ?? '')?.addr : chat.grpid) ?? chat.id;

export const avatarHue = (key: string) => {
  let hash = 0;
  for (const c of key) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return hash % 360;
};

/** The letter avatar as an image, for notifications. */
export function avatarImage(name: string, key: string): string {
  const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 });
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = `hsl(${avatarHue(key)} 42% 42%)`;
  ctx.arc(48, 48, 48, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '600 48px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(([...name.trim()][0] ?? '?').toUpperCase(), 48, 51);
  return canvas.toDataURL();
}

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

export const chatImage = (client: DcClient, chat: Chat) =>
  chat.type === 'single' ? client.contacts.get(chat.contact ?? '')?.avatar : chat.avatar;

export const mediaFiles = new WeakMap<Element, { blob: Blob; name: string }>();

/** Shows the image or video of `opener` large, with the other images and videos of the chat a step away. */
export function lightbox(opener: HTMLElement) {
  const items = [...(opener.closest('.messages') ?? document).querySelectorAll<HTMLElement>('.attachment .image > :is(img, video)')];
  let index = Math.max(0, items.findIndex(el => opener.contains(el)));
  // An own URL, because a redrawn message revokes those of its old node.
  const shown = ref<{ url: string; name: string; video: boolean }>();
  const video = ref<HTMLVideoElement>();
  const step = (d: number) => items.length > 1 && show(index + d);
  function show(i: number) {
    index = (i + items.length) % items.length;
    const file = mediaFiles.get(items[index]);
    if (!file) return;
    video.value?.pause();
    if (shown.value) URL.revokeObjectURL(shown.value.url);
    shown.value = { url: URL.createObjectURL(file.blob), name: file.name, video: items[index] instanceof HTMLVideoElement };
    void nextTick(() => {
      if (shown.value?.video) video.value?.play().catch(() => undefined);
      else video.value?.load();
    });
  }
  show(index);
  const dlg = showModal({
    class: 'lightbox', label: t('image.title'),
    onClose: () => { video.value?.pause(); if (shown.value) URL.revokeObjectURL(shown.value.url); opener.focus(); },
  }, () => {
    const f = shown.value;
    return [
      <div class="bar">
        <span class="name">{f?.name}</span>
        <a class="icon-button" href={f?.url} download={f?.name} title={t('image.download')} aria-label={t('image.download')}><Icon d={ICONS.download} /></a>
        <IconButton class="icon-button close" d={ICONS.close} label={t('close')} onClick={() => dlg.close()} />
      </div>,
      items.length > 1 ? <IconButton class="icon-button prev" d={ICONS.back} label={t('image.previous')} onClick={() => step(-1)} /> : null,
      <img alt={f?.name ?? ''} src={f && !f.video ? f.url : undefined} hidden={!f || f.video} />,
      <video ref={video} controls playsinline src={f?.video ? f.url : undefined} hidden={!f?.video} />,
      items.length > 1 ? <IconButton class="icon-button next" d={ICONS.forward} label={t('image.next')} onClick={() => step(1)} /> : null,
    ];
  });
  dlg.addEventListener('click', ev => { if (ev.target === dlg) dlg.close(); });
  dlg.addEventListener('keydown', ev => {
    if (ev.target === video.value) return;
    if (ev.key === 'ArrowLeft') step(-1);
    else if (ev.key === 'ArrowRight') step(1);
  });
  dlg.querySelector<HTMLElement>('.close')?.focus();
}

/** Shows where a link that can imitate another address really leads, like Delta Chat Desktop. */
export function confirmLink(href: string) {
  dialog(t('link.title'), () => [<p>{t('link.suspicious', { host: new URL(href).hostname })}</p>, <code class="link-target">{href}</code>], [
    { label: t('cancel') },
    { label: t('link.open'), primary: true, onClick: () => { window.open(href, '_blank', 'noopener,noreferrer'); } },
  ]);
}

export function formatFingerprint(fp: string): string {
  return (fp.match(/.{1,4}/g) ?? []).join(' ');
}

/** Like core's recode_to_avatar_size(): a square of at most 512 px and 60 KB. */
export async function avatarFromFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(t('profile.avatarInvalid')); });
  const side = Math.min(bitmap.width, bitmap.height);
  for (const size of [512, 384, 256]) {
    const px = Math.min(size, side);
    const canvas = Object.assign(document.createElement('canvas'), { width: px, height: px });
    canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, px, px);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 60_000) return `data:image/jpeg;base64,${await blobToBase64(blob)}`;
    }
  }
  throw new Error(t('profile.avatarInvalid'));
}
