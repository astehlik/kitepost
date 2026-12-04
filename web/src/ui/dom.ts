import { createApp, type VNodeChild } from 'vue';
import { getLanguage } from '../i18n';
type Child = Node | string | false | null | undefined;
type Attrs = Record<string, string | boolean | ((ev: Event) => void) | undefined>;

/** Creates an element. Strings become text nodes, never HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

export function clear(el: Element) {
  el.replaceChildren();
}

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

/** Shows `text` on `button` for a moment, e.g. "Copied". */
export function flashLabel(button: HTMLButtonElement, text: string) {
  const label = button.dataset.label ?? button.textContent ?? '';
  button.dataset.label = label;
  button.textContent = text;
  clearTimeout(Number(button.dataset.timer));
  button.dataset.timer = String(setTimeout(() => { button.textContent = label; delete button.dataset.label; }, 2500));
}

export type DialogAction = { label: string; primary?: boolean; onClick?: (button: HTMLButtonElement) => boolean | void | Promise<boolean | void> };

export function dialog(title: string, body: Node, actions: DialogAction[]) {
  const dlg = h('dialog', { class: 'dialog' });
  const error = h('p', { class: 'error', hidden: true });
  let running = false;
  const buttons: HTMLButtonElement[] = actions.map(a => {
    const button = h('button', { class: a.primary ? 'primary' : '' }, a.label);
    button.addEventListener('click', async () => {
      if (running) return;
      running = true;
      error.hidden = true;
      for (const b of buttons) b.disabled = true;
      button.setAttribute('aria-busy', 'true');
      try {
        if ((await a.onClick?.(button)) !== false) dlg.close();
      } catch (e) {
        error.textContent = e instanceof Error ? e.message : String(e);
        error.hidden = false;
      } finally {
        running = false;
        for (const b of buttons) b.disabled = false;
        button.removeAttribute('aria-busy');
      }
    });
    return button;
  });
  // Escape would close the dialog while its action is still running.
  dlg.addEventListener('cancel', ev => { if (running) ev.preventDefault(); });
  dlg.append(h('h2', {}, title), body, error, h('div', { class: 'actions' }, ...buttons));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

/** A dialog that only says something, one paragraph per entry of `text`. */
export function textDialog(title: string, text: string | string[], actions: DialogAction[]) {
  return dialog(title, h('div', {}, ...[text].flat().map(p => h('p', {}, p))), actions);
}

/** Like dialog(), with a body that Vue renders until the dialog closes; `autofocus` picks the focused field. */
export function vueDialog(title: string, body: () => VNodeChild, actions: DialogAction[]) {
  const el = h('div', {});
  const app = createApp({ render: body });
  app.mount(el);
  const dlg = dialog(title, el, actions);
  dlg.addEventListener('close', () => app.unmount());
  return dlg;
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
