import { shallowRef } from 'vue';
import { getLanguage } from '../../i18n';

export function formatFingerprint(fp: string): string {
  return (fp.match(/.{1,4}/g) ?? []).join(' ');
}

const DATE_LOCALE = 'postmaennche-date-locale';

export const DATE_LOCALES = ['auto', 'en-US', 'en-GB', 'de-DE'] as const;

export type DateLocale = (typeof DATE_LOCALES)[number];

const chosenDateLocale = shallowRef<DateLocale>();

/** The date format chosen in this browser; "auto" follows the browser's language. */
export function getDateLocale(): DateLocale {
  if (!chosenDateLocale.value) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(DATE_LOCALE);
    } catch {
      // Storage can be blocked.
    }
    chosenDateLocale.value = DATE_LOCALES.find(l => l === saved) ?? 'auto';
  }
  return chosenDateLocale.value;
}

export function setDateLocale(locale: DateLocale) {
  chosenDateLocale.value = locale;
  try {
    if (locale === 'auto') localStorage.removeItem(DATE_LOCALE);
    else localStorage.setItem(DATE_LOCALE, locale);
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
