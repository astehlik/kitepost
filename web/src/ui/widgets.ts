import type { DcClient } from '../dc/client';
import type { Chat } from '../dc/types';
import { getLanguage, LANGUAGES, setLanguage, t, type Lang } from '../i18n';
import { isVcard, parseVcard, type VcardContact } from '../dc/vcard';
import type { AttachmentData } from '../wasm';
import { blobToBase64, dialog, h, whileBusy } from './dom';
import { emojiPicker, popover } from './emoji';
import { sendErrorKind } from './send-error';
import { ICONS } from './icons';

export const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const INLINE_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/ogg']);
export const playableVideo = (mime: string) => INLINE_VIDEO_TYPES.has(mime) && document.createElement('video').canPlayType(mime) !== '';

export const root = () => document.getElementById('app')!;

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

export function field(label: string, input: HTMLElement, hint?: string) {
  return h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);
}

export function errorBox() {
  return h('p', { class: 'error', hidden: true });
}

export function showError(box: HTMLElement, e: unknown) {
  box.textContent = e instanceof Error ? e.message : String(e);
  box.hidden = false;
}

/**
 * Password managers file a passphrase under a username. Without a username field, KeePassXC
 * misreads the first of two passphrase fields, so both forms get the same fixed one.
 */
export function passwordManagerUsername() {
  return h('input', {
    type: 'text', name: 'username', autocomplete: 'username', value: 'Kitepost', readonly: true,
    tabindex: '-1', 'aria-hidden': 'true', class: 'visually-hidden',
  });
}

export function rememberField() {
  const box = h('input', { type: 'checkbox' });
  const el = h('div', { class: 'remember' },
    h('label', { class: 'check' }, box, t('remember.label')),
    h('small', { class: 'hint' }, t('remember.hint')));
  return { el, box };
}

export function languageSelect(onChange: () => void) {
  const select = h('select', { 'aria-label': t('language') },
    ...Object.entries(LANGUAGES).map(([code, name]) => h('option', { value: code, selected: code === getLanguage() }, name)));
  select.addEventListener('change', () => {
    setLanguage(select.value as Lang);
    onChange();
  });
  return select;
}

export function errorDialog(e: unknown) {
  const raw = e instanceof Error ? e.message : String(e);
  const kind = sendErrorKind(raw);
  dialog(t('error.title'), h('div', {}, h('p', {}, kind ? t(`sendError.${kind}`) : raw), kind ? h('p', { class: 'error-detail' }, raw) : null),
    [{ label: t('ok'), primary: true }]);
}

/** A click handler that keeps its button busy while `job` runs and reports failures. */
export const busyClick = (job: () => Promise<unknown>) => (ev: Event) =>
  void whileBusy(ev.currentTarget as HTMLButtonElement, job).catch(errorDialog);

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export function openReactions(anchor: HTMLElement, react: (emoji: string) => void) {
  const box = h('div', { class: 'quick-reactions' });
  const close = popover(anchor, box);
  const choose = (emoji: string) => { close(); react(emoji); };
  box.append(...QUICK_REACTIONS.map(e => h('button', { type: 'button', class: 'emoji', onclick: () => choose(e) }, e)),
    h('button', { type: 'button', class: 'emoji more', title: t('emoji.more'), 'aria-label': t('emoji.more'), onclick: () => box.replaceChildren(emojiPicker(choose)) }, '＋'));
}

export function icon(d: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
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

export function showMenu(anchor: HTMLElement, at: DOMRect, ...items: ([label: string, d: string, run: () => void] | null)[]) {
  const box = h('div', { class: 'menu', role: 'menu' }, ...items.map(i => {
    if (!i) return null;
    const b = h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); i[2](); } }, h('span', {}, i[0]));
    b.prepend(icon(i[1]));
    return b;
  }));
  const close = popover(anchor, box, at);
}

export function iconButton(d: string, label: string, onclick: (ev: Event) => void): HTMLButtonElement {
  const b = h('button', { type: 'button', title: label, 'aria-label': label, onclick });
  b.append(icon(d));
  return b;
}

/** Letter avatar with a stable color per address, like Delta Chat's. */
export function avatar(name: string, key: string, content?: Node, image?: string) {
  const el = h('span', { class: 'avatar', 'aria-hidden': 'true' },
    image ? h('img', { src: image, alt: '' }) : content ?? h('span', {}, ([...name.trim()][0] ?? '?').toUpperCase()));
  el.style.background = `hsl(${avatarHue(key)} 42% 42%)`;
  return el;
}

export const NOTIFY_LATER = 'kitepost-notify-later';

export function notificationState(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

export async function askNotifications() {
  await Notification.requestPermission();
  window.dispatchEvent(new Event('notify-permission'));
}

export function notifyLater(): boolean {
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
  const canvas = h('canvas', { width: '96', height: '96' });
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

export function chatAvatar(client: DcClient, chat: Chat) {
  if (chat.type === 'self') return avatar('', 'self', icon(ICONS.star));
  const contact = chat.type === 'single' ? client.contacts.get(chat.contact ?? '') : undefined;
  const el = avatar(client.chatTitle(chat), chatAvatarKey(client, chat), undefined, chatImage(client, chat));
  if (contact && client.freshness(contact) === 'recent') el.classList.add('seen');
  return el;
}

/** A row clicks, checks a box that the caller keeps across refreshes, or, with neither, only shows; `extra` follows it, e.g. a remove button. */
export type ListRow = { name: string; sub?: string; badge: Element; onclick?: (ev: Event) => void; check?: HTMLInputElement; extra?: Element | null; attrs?: Record<string, string> };

/** A search field over a list of contacts or chats, filtering by name and address; `lead` rows show only without a query. */
export function searchList(o: { label: string; rows: () => ListRow[]; lead?: () => ListRow[]; empty: () => string; class?: string }) {
  const search = h('input', { type: 'search', placeholder: o.label, 'aria-label': o.label });
  const list = h('ul', { class: `chatlist contacts ${o.class ?? ''}`.trim() });
  const item = (r: ListRow) => {
    const content = [r.check ?? null, r.badge, h('div', { class: 'item' }, h('strong', {}, r.name), r.sub ? h('small', {}, r.sub) : null)];
    const main = r.check ? h('label', {}, ...content)
      : r.onclick ? h('button', { type: 'button', onclick: r.onclick }, ...content)
      : h('div', {}, ...content);
    return h('li', r.attrs ?? {}, main, r.extra ?? null);
  };
  function refresh() {
    const q = search.value.trim().toLowerCase();
    const rows = o.rows().filter(r => !q || r.name.toLowerCase().includes(q) || !!r.sub?.toLowerCase().includes(q));
    list.replaceChildren(...(q ? [] : o.lead?.() ?? []).map(item), ...rows.map(item));
    if (!rows.length) list.append(h('li', { class: 'empty' }, q ? t('contacts.noMatch') : o.empty()));
  }
  search.addEventListener('input', refresh);
  refresh();
  return { search: h('div', { class: 'search' }, search), input: search, list, refresh };
}

export const mediaFiles = new WeakMap<Element, { blob: Blob; name: string }>();

/** Shows the image or video of `opener` large, with the other images and videos of the chat a step away. */
export function lightbox(opener: HTMLElement) {
  const items = [...(opener.closest('.messages') ?? document).querySelectorAll<HTMLElement>('.attachment .image > :is(img, video)')];
  let index = Math.max(0, items.findIndex(el => opener.contains(el)));
  // An own URL, because a redrawn message revokes those of its old node.
  let url = '';
  const img = h('img', { alt: '' });
  const video = h('video', { controls: true, playsinline: true });
  const name = h('span', { class: 'name' });
  const save = h('a', { class: 'icon-button', title: t('image.download'), 'aria-label': t('image.download') }, icon(ICONS.download));
  const step = (d: number) => items.length > 1 && show(index + d);
  const prev = iconButton(ICONS.back, t('image.previous'), () => step(-1));
  const next = iconButton(ICONS.forward, t('image.next'), () => step(1));
  const close = iconButton(ICONS.close, t('close'), () => dlg.close());
  const dlg = h('dialog', { class: 'lightbox', 'aria-label': t('image.title') },
    h('div', { class: 'bar' }, name, save, close), prev, img, video, next);
  for (const b of [prev, next, close]) b.classList.add('icon-button');
  prev.classList.add('prev');
  next.classList.add('next');
  prev.hidden = next.hidden = items.length < 2;
  function show(i: number) {
    index = (i + items.length) % items.length;
    const file = mediaFiles.get(items[index]);
    if (!file) return;
    const isVideo = items[index] instanceof HTMLVideoElement;
    video.pause();
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(file.blob);
    img.hidden = isVideo;
    video.hidden = !isVideo;
    if (isVideo) {
      video.src = url;
      img.removeAttribute('src');
      video.play().catch(() => undefined);
    } else {
      img.src = url;
      video.removeAttribute('src');
      video.load();
    }
    save.href = url;
    img.alt = name.textContent = save.download = file.name;
  }
  dlg.addEventListener('click', ev => { if (ev.target === dlg) dlg.close(); });
  dlg.addEventListener('keydown', ev => {
    if (ev.target === video) return;
    if (ev.key === 'ArrowLeft') step(-1);
    else if (ev.key === 'ArrowRight') step(1);
  });
  dlg.addEventListener('close', () => { video.pause(); URL.revokeObjectURL(url); dlg.remove(); opener.focus(); });
  document.body.append(dlg);
  dlg.showModal();
  close.focus();
  show(index);
}

/** Shows where a link that can imitate another address really leads, like Delta Chat Desktop. */
export function confirmLink(href: string) {
  dialog(t('link.title'), h('div', {},
    h('p', {}, t('link.suspicious', { host: new URL(href).hostname })),
    h('code', { class: 'link-target' }, href)), [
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
    const canvas = h('canvas', { width: String(px), height: String(px) });
    canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, px, px);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 60_000) return `data:image/jpeg;base64,${await blobToBase64(blob)}`;
    }
  }
  throw new Error(t('profile.avatarInvalid'));
}

export function avatarPicker(preview: () => Element, current: () => string | undefined, set: (dataUrl: string | undefined) => Promise<unknown>): Element {
  const picture = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': t('profile.avatarChoose') });
  const row = h('div', { class: 'avatar-row' });
  const render = () => row.replaceChildren(preview(),
    h('div', { class: 'row' },
      h('button', { type: 'button', onclick: () => picture.click() }, t('profile.avatarChoose')),
      current() ? h('button', { type: 'button', onclick: busyClick(async () => { await set(undefined); render(); }) }, t('profile.avatarRemove')) : null),
    picture);
  picture.addEventListener('change', () => {
    const file = picture.files?.[0];
    picture.value = '';
    if (file) void avatarFromFile(file).then(set).then(render).catch(errorDialog);
  });
  render();
  return row;
}
