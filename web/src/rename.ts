// Moves the settings of builds before the rename to Postmännche. Imported first in main.ts,
// because the language and theme are read when their modules load.

const KEYS: [string, string][] = [
  ['kitepost-lang', 'postmaennche-lang'],
  ['kitepost-theme', 'postmaennche-theme'],
  ['kitepost-date-locale', 'postmaennche-date-locale'],
  ['kitepost-notify-later', 'postmaennche-notify-later'],
  ['kitepost.transferBase', 'postmaennche.transferBase'],
];

try {
  for (const [old, next] of KEYS) {
    const value = localStorage.getItem(old);
    if (value === null) continue;
    if (localStorage.getItem(next) === null) localStorage.setItem(next, value);
    localStorage.removeItem(old);
  }
} catch {
  // Storage can be blocked.
}

const lang = /(?:^|; )kitepost_lang=(\w+)/.exec(document.cookie)?.[1];
if (lang) {
  if (!/(?:^|; )postmaennche_lang=/.test(document.cookie))
    document.cookie = `postmaennche_lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`;
  document.cookie = 'kitepost_lang=; Path=/; Max-Age=0; SameSite=Lax';
}
