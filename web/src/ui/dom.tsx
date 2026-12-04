import { createApp, ref, type VNodeChild } from 'vue';
import { getLanguage } from '../i18n';

/** Disables `button` and marks it busy while `job` runs; clicks meanwhile are ignored. */
export async function whileBusy<T>(button: HTMLButtonElement, job: () => Promise<T>): Promise<T | undefined> {
  if (button.getAttribute('aria-busy') === 'true') return undefined;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    return await job();
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

type DialogAction = {
  label: string | (() => string);
  primary?: boolean;
  /** Returning false keeps the dialog open; a thrown error is shown in it. */
  onClick?: (button: HTMLButtonElement) => boolean | void | Promise<boolean | void>;
};

/** Shows a modal `<dialog>` whose content Vue renders until it closes; `autofocus` picks the focused element. */
export function showModal(o: { class: string; label?: string; onClose?: () => void }, render: () => VNodeChild): HTMLDialogElement {
  const dlg = document.createElement('dialog');
  dlg.className = o.class;
  if (o.label) dlg.setAttribute('aria-label', o.label);
  const app = createApp({ render });
  app.mount(dlg);
  dlg.addEventListener('close', () => {
    o.onClose?.();
    app.unmount();
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

export function dialog(title: string, body: () => VNodeChild, actions: DialogAction[]) {
  const error = ref<string>();
  const running = ref<DialogAction>();
  async function run(a: DialogAction, ev: MouseEvent) {
    if (running.value) return;
    const button = ev.currentTarget as HTMLButtonElement;
    running.value = a;
    error.value = undefined;
    try {
      if ((await a.onClick?.(button)) !== false) dlg.close();
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
    } finally {
      running.value = undefined;
    }
  }
  const dlg = showModal({ class: 'dialog' }, () => [
    <h2>{title}</h2>,
    <div>{body()}</div>,
    <p class="error" hidden={!error.value}>{error.value}</p>,
    <div class="actions">{actions.map(a =>
      <button class={a.primary ? 'primary' : undefined} disabled={!!running.value} aria-busy={running.value === a ? 'true' : undefined}
        onClick={(ev: MouseEvent) => void run(a, ev)}>{typeof a.label === 'function' ? a.label() : a.label}</button>)}
    </div>,
  ]);
  // Escape would close the dialog while its action is still running.
  dlg.addEventListener('cancel', ev => { if (running.value) ev.preventDefault(); });
  return dlg;
}

/** A dialog that only says something, one paragraph per entry of `text`. */
export function textDialog(title: string, text: string | string[], actions: DialogAction[]) {
  return dialog(title, () => [text].flat().map(p => <p>{p}</p>), actions);
}

/** Opens Vue-rendered content above `anchor` (or `at`) and closes it on Escape, outside clicks or when `close` is called. */
export function popover(anchor: HTMLElement, render: () => VNodeChild, o: { at?: DOMRect; focus?: string } = {}): () => void {
  const rect = o.at ?? anchor.getBoundingClientRect();
  const box = document.createElement('div');
  box.className = 'popover';
  const app = createApp({ render });
  app.mount(box);
  box.style.bottom = `${window.innerHeight - rect.top + 6}px`;
  const close = () => {
    app.unmount();
    box.remove();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', escape, true);
  };
  const outside = (ev: Event) => { if (!box.contains(ev.target as Node) && ev.target !== anchor) close(); };
  const escape = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', escape, true);
  document.body.append(box);
  box.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(box.offsetWidth + 8, 340)))}px`;
  if (box.getBoundingClientRect().top < 8) {
    box.style.bottom = '';
    box.style.top = `${Math.min(rect.bottom + 6, window.innerHeight - box.offsetHeight - 8)}px`;
  }
  if (o.focus) box.querySelector<HTMLElement>(o.focus)?.focus();
  return close;
}

/** Inserts `text` at the cursor of `input`, replacing `from`..cursor. */
export function insertAtCursor(input: HTMLTextAreaElement, text: string, from = input.selectionStart) {
  const end = input.selectionEnd;
  input.setRangeText(text, from, end, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

/** Inserts an SVG that our own WASM generated from a fixed template. */
export function trustedSvg(svg: string): Element {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg' || root.querySelector('script,foreignObject')) throw new Error('bad svg');
  return document.importNode(root, true);
}

const DATE_LOCALE = 'kitepost-date-locale';
export const DATE_LOCALES = ['auto', 'en-US', 'en-GB', 'de-DE'] as const;
export type DateLocale = (typeof DATE_LOCALES)[number];
let chosenDateLocale: DateLocale | undefined;

/** The date format chosen in this browser; "auto" follows the browser's language. */
export function getDateLocale(): DateLocale {
  if (!chosenDateLocale) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(DATE_LOCALE);
    } catch {
      // Storage can be blocked.
    }
    chosenDateLocale = DATE_LOCALES.find(l => l === saved) ?? 'auto';
  }
  return chosenDateLocale;
}

export function setDateLocale(locale: DateLocale) {
  chosenDateLocale = locale;
  try {
    if (locale === 'auto') localStorage.removeItem(DATE_LOCALE);
    else localStorage.setItem(DATE_LOCALE, locale);
  } catch {
    // Storage can be blocked; the choice then lasts until the page is reloaded.
  }
}

const THEME = 'kitepost-theme';
export const THEMES = ['auto', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** The color scheme chosen in this browser; "auto" follows the system. */
export function getTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME);
    return THEMES.find(x => x === saved) ?? 'auto';
  } catch {
    return 'auto';
  }
}

export function applyTheme(theme = getTheme()) {
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  applyTheme(theme);
  try {
    if (theme === 'auto') localStorage.removeItem(THEME);
    else localStorage.setItem(THEME, theme);
  } catch {
    // Storage can be blocked; the choice then lasts until the page is reloaded.
  }
}

export function dateLocale(choice = getDateLocale()): string {
  return choice === 'auto' ? navigator.language || getLanguage() : choice;
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'medium' });
}

/** "5 minutes ago", "3 days ago" … in the UI language. */
export function formatAgo(ts: number): string {
  const rtf = new Intl.RelativeTimeFormat(getLanguage(), { numeric: 'auto' });
  const minutes = Math.max(1, Math.round((Date.now() - ts) / 60_000));
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 24 * 60) return rtf.format(-Math.round(minutes / 60), 'hour');
  const days = Math.round(minutes / 1440);
  if (days < 30) return rtf.format(-days, 'day');
  return days < 365 ? rtf.format(-Math.round(days / 30), 'month') : rtf.format(-Math.round(days / 365), 'year');
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });
}

export function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export function blobToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',', 2)[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
