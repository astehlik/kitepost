// One-time invite links that create chatmail accounts while open registration is disabled.
// Accounts are created exactly like chatmaild's User.set_password(): <mailboxes>/<addr>/password.

import { createServer } from 'node:http';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import QRCode from 'qrcode';
import { LANGUAGES, requestLanguage, translator } from './i18n.mjs';
import { hashPassword } from './sha512crypt.mjs';
import { handoffs } from './handoff.mjs';
import { setupLinks } from './setup-links.mjs';

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const MAIL_DOMAIN = (process.env.MAIL_DOMAIN ?? '').toLowerCase();
const MAILBOXES_DIR = process.env.MAILBOXES_DIR ?? '/mailboxes';
const DATA_FILE = process.env.DATA_FILE ?? '/data/invites.json';
const SETUP_FILE = process.env.SETUP_FILE ?? join(dirname(DATA_FILE), 'setup-links.json');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? '';
const APP_URL = process.env.APP_URL ?? '../app/';
const USERNAME_LENGTH = Number(process.env.USERNAME_LENGTH ?? 9);
const SELF_SIGNED = MAIL_DOMAIN.startsWith('_');
/** The name the operator gives the service, e.g. "Family chat"; compose passes an empty one when unset. */
const SITE_NAME = process.env.SITE_NAME || '';
// Absolute base for QR codes; the default matches the documented /join/ location.
const PUBLIC_URL = process.env.PUBLIC_URL;
const DOWNLOAD_URL = 'https://get.delta.chat';

if (!MAIL_DOMAIN) throw new Error('MAIL_DOMAIN is required');
if (ADMIN_TOKEN && ADMIN_TOKEN.length < 24) throw new Error('ADMIN_TOKEN must be at least 24 characters');

const MiB = 1024 * 1024;
const handoff = handoffs({
  mailDomain: MAIL_DOMAIN,
  mailboxesDir: MAILBOXES_DIR,
  dir: process.env.HANDOFF_DIR ?? join(dirname(DATA_FILE), 'handoff'),
  chunkSize: Number(process.env.HANDOFF_CHUNK_SIZE ?? 8 * MiB),
  maxSize: Number(process.env.HANDOFF_MAX_MB ?? 512) * MiB,
  maxTotal: Number(process.env.HANDOFF_TOTAL_MB ?? 2048) * MiB,
});
const setup = setupLinks({ file: SETUP_FILE, mailboxesDir: MAILBOXES_DIR });

const sha256 = s => createHash('sha256').update(s).digest('hex');

// ------------------------------------------------------------------ storage

let invites = [];
let writing = Promise.resolve();

async function load() {
  try {
    invites = JSON.parse(await readFile(DATA_FILE, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

function persist() {
  writing = writing.then(async () => {
    const tmp = `${DATA_FILE}.tmp`;
    await writeFile(tmp, JSON.stringify(invites, null, 1), { mode: 0o600 });
    await rename(tmp, DATA_FILE);
  });
  return writing;
}

function isActive(inv, now = Date.now()) {
  return !inv.revoked && inv.usesLeft > 0 && (!inv.expires || inv.expires > now);
}

// ------------------------------------------------------------------ accounts

const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
const PW_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const randomString = (alphabet, n) => Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join('');

async function createAccount() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const addr = `${randomString(ALNUM, USERNAME_LENGTH)}@${MAIL_DOMAIN}`;
    const dir = join(MAILBOXES_DIR, addr);
    try {
      await stat(join(dir, 'password'));
      continue;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const password = randomString(PW_ALPHABET, 22);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, `password.tmp-${randomInt(10_000_000)}`);
    await writeFile(tmp, `{SHA512-CRYPT}${hashPassword(password)}`, { mode: 0o600 });
    await rename(tmp, join(dir, 'password'));
    await writeFile(join(dir, 'enforceE2EEincoming'), '', { mode: 0o600 });
    return { addr, password };
  }
  throw new Error('could not find a free address');
}

// Removing the password first stops logins and deliveries even if Dovecot still writes into the Maildir.
async function deleteAccount(addr) {
  const dir = join(MAILBOXES_DIR, addr);
  await rm(join(dir, 'password'), { force: true });
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  await handoff.forget(addr);
}

function dclogin(addr, password) {
  const params = new URLSearchParams({ p: password, v: '1' });
  if (SELF_SIGNED) params.set('ic', '3');
  return `dclogin:${encodeURIComponent(addr).replace('%40', '@')}?${params}`;
}

// ------------------------------------------------------------------ HTML

const esc = s =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * `switchLanguage` adds the language select at the top right, for pages that can safely be reloaded.
 * `root` leads from the page's path back to the service root; `wide` is for the admin table.
 */
function page(lang, title, body, { script, switchLanguage = false, root = '', wide = false } = {}) {
  const select = switchLanguage
    ? `<form class="lang-switch" method="get"><select name="lang" aria-label="${translator(lang)('language')}">${Object.entries(
        LANGUAGES,
      )
        .map(
          ([code, m]) =>
            `<option value="${code}" lang="${code}"${code === lang ? ' selected' : ''}>${m.langName}</option>`,
        )
        .join('')}</select></form>`
    : '';
  const scripts = [...(switchLanguage ? ['lang.js'] : []), ...(script ? [script] : [])];
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<title>${esc(title)}</title><link rel="icon" href="${root}${versioned('icon.svg')}" type="image/svg+xml">
<link rel="stylesheet" href="${root}${versioned('style.css')}"></head>
<body><main class="card${wide ? ' wide' : ''}"><div class="card-head">${LOGO}
<div class="card-tools">${select}</div></div>${body}</main>${scripts.map(s => `<script src="${root}${versioned(s)}" type="module"></script>`).join('')}</body></html>`;
}

/** The mark of the web client (components/Logo.tsx), coloured by the stylesheet. */
const LOGO = `<svg class="logo card-logo" viewBox="0 0 64 64" aria-hidden="true"><path class="logo-ribbons" d="M39 15Q47 13 51 7.5M40 17Q49 17 55 13"/><path class="logo-cap" d="M22.5 19A9.5 11 0 0 1 41.5 19Z"/><path class="logo-seam" d="M25.5 14Q32 11.5 38.5 14"/><path class="logo-body" d="M8 32a12 12 0 0 1 12-12h24a12 12 0 0 1 12 12v10a12 12 0 0 1-12 12H24l-11 8 2-9.5A12 12 0 0 1 8 42z"/><circle class="logo-face" cx="23.5" cy="30.5" r="3.6"/><circle class="logo-face" cx="40.5" cy="30.5" r="3.6"/><path class="logo-face logo-mouth" d="M24.5 39.5H39.5L32 45.5Z"/></svg>`;

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
};

function send(res, status, body, type = 'text/html; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function invalidPage(lang) {
  const T = translator(lang);
  return page(
    lang,
    T('invalidTitle'),
    `<h1>${T('invalidHeading')}</h1>
<p>${T('invalidText')}</p>`,
    { switchLanguage: true },
  );
}

/** iPadOS identifies as a Mac and gets the computer layout, which also has the buttons for the phone. */
const isMobile = req => /Android|iPhone|iPad|iPod|Mobile/i.test(req.headers['user-agent'] ?? '');

function invitePage(lang, inv, mobile) {
  const T = translator(lang);
  const site = SITE_NAME || 'Delta Chat';
  return page(
    lang,
    T('inviteTitle', { site }),
    `<h1>${T('inviteHeading', { site: esc(site) })}</h1>
<p>${T('inviteText')}</p>
${inv.note ? `<p class="note">${esc(inv.note)}</p>` : ''}
${mobile ? `<p class="small">${T('inviteInstallHint', { link: `href="${DOWNLOAD_URL}" rel="noopener noreferrer"` })}</p>` : ''}
<p class="small">${T(inv.usesLeft > 1 ? 'inviteNothingYet' : 'inviteOnce')}</p>
<form method="post" class="actions"><button class="primary" type="submit">${T('inviteButton')}</button></form>`,
    { script: 'submit.js', switchLanguage: true },
  );
}

function publicUrl(req, path) {
  return new URL(path, PUBLIC_URL ?? `https://${req.headers.host}/join/`).href;
}

const qrCode = text => QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 320 });

// Relative links of pages under s/ lead one level up; an absolute APP_URL stays as it is.
const appUrlFrom = root => (/^[a-z][a-z0-9+.-]*:/i.test(APP_URL) ? APP_URL : root + APP_URL);

/** Creates the account's setup link; the login code and the QR codes that contain secrets are sealed in it. */
async function createSetupLink(account, req) {
  const login = dclogin(account.addr, account.password);
  return setup.create(account.addr, async path =>
    JSON.stringify({
      login,
      loginQr: await qrCode(login),
      linkQr: await qrCode(publicUrl(req, path)),
    }),
  );
}

/** The page after redeeming an invite; it can be opened again until a device has logged in. */
/** Outline icons of the result page's choices, drawn like the web client's. */
const ICONS = {
  browser: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 9h18M6 6.5h.01M9 6.5h.01',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
  bookmark: 'M7 3h10a1 1 0 0 1 1 1v17l-6-4-6 4V4a1 1 0 0 1 1-1z',
};

async function setupPage(lang, link, req) {
  const T = translator(lang);
  if (!link.sealed) {
    return page(
      lang,
      T('setupUsedHeading'),
      `<h1>${T('setupUsedHeading')}</h1>
<p>${T('setupUsedText', { addr: esc(link.addr) })}</p>`,
      { root: '../' },
    );
  }
  const mobile = isMobile(req);
  const step = (
    name,
    title,
    body,
    forward = '',
  ) => `<section class="step${name === 'save' ? ' save' : ''}" data-step="${name}" hidden>
    <h2 tabindex="-1">${title}</h2>
    ${body}
    <div class="step-actions"><button type="button" data-back>${T('back')}</button><span class="step-forward">${forward}</span></div>
  </section>`;
  const numbered = (n, title) => T('stepOf', { n, total: 2, title });
  const option = (to, icon, title, text) => `<button type="button" class="way-option" data-go="${to}">
      <svg class="way-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>
      <span><strong>${title}</strong><small>${text}</small></span>
      <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>`;
  const options = [
    option('web', ICONS.browser, T('readyWebHeading'), T('readyWebCard')),
    // The invite message installs Delta Chat first, so on a phone the way leads straight to the app.
    mobile
      ? option('app', ICONS.phone, T('readyThisPhoneHeading'), T('readyThisPhoneCard'))
      : option('install', ICONS.phone, T('readyPhoneOnlyHeading'), T('readyPhoneCard')),
  ];
  if (mobile) options.reverse();
  const choose = `<section class="step" data-step="choose">
    <h2 tabindex="-1">${T('readyChoose')}</h2>
    <div class="ways">${options.join('')}${option('save', ICONS.bookmark, T('saveHeading'), T('saveCard'))}</div>
  </section>`;
  const installLink = `href="${DOWNLOAD_URL}" rel="noopener noreferrer"`;
  const install = mobile
    ? ''
    : step(
        'install',
        numbered(1, T('readyInstallHeading')),
        `<p>${T('readyInstallText')}</p>
    <img class="qr" src="${await qrCode(DOWNLOAD_URL)}" alt="${T('readyInstallQrAlt')}" width="320" height="320">
    <p><a class="button" href="${DOWNLOAD_URL}" rel="noopener noreferrer">${T('readyInstallButton')}</a></p>
    <p class="small">${T('readyInstalledHint')}</p>`,
        `<button type="button" class="primary" data-go="app">${T('installed')}</button>`,
      );
  const app = step(
    'app',
    mobile ? T('readyThisAppHeading') : numbered(2, T('readyAppHeading')),
    `<p>${T(mobile ? 'readyThisAppText' : 'readyAppText')}</p>
    ${
      mobile
        ? `<p class="small">${T('readyThisInstallHint', { link: installLink })}</p>`
        : `<img class="qr" data-login-qr alt="${T('readyQrAlt')}" width="320" height="320">`
    }
    <p class="warn">${T('readyAppOnce')}</p>
    <p class="small">${T('readyPhoneOnlyLater')}</p>`,
    `<a class="button primary" data-app>${T('readyAppButton')}</a>`,
  );
  const web = step(
    'web',
    T('readyWebHeading'),
    `<p>${T('readyWebText')}</p>`,
    `<a class="button primary" data-web>${T('readyWebButton')}</a>`,
  );
  // A phone can neither scan its own screen nor print easily, so it shares or copies the link.
  const save = step(
    'save',
    T('saveHeading'),
    mobile
      ? `<p>${T('saveText')} ${T('saveTextMobile')}</p>
    <p><input type="text" readonly aria-label="${T('saveLinkLabel')}"></p>
    <p class="buttons"><button type="button" class="primary" data-share hidden>${T('saveShare')}</button>
      <button type="button" data-copy data-copied="${T('saveCopied')}">${T('saveCopy')}</button></p>`
      : `<p>${T('saveText')}</p>
    <img class="qr" data-link-qr alt="${T('saveQrAlt')}" width="320" height="320">
    <p><input type="text" readonly aria-label="${T('saveLinkLabel')}"></p>
    <p class="buttons"><button type="button" data-copy data-copied="${T('saveCopied')}">${T('saveCopy')}</button>
      <button type="button" data-print>${T('savePrint')}</button></p>`,
  );
  return page(
    lang,
    T('readyTitle'),
    `<h1>${T('readyTitle')}</h1>
<p>${T('readyAddress', { addr: esc(link.addr) })}</p>
<div id="setup" data-sealed="${esc(link.sealed)}" data-app-url="${esc(appUrlFrom('../'))}" data-failed="${esc(T('setupFailed'))}">
  <p class="status">${T('setupLoading')}</p>
  <div class="ready" hidden>
    <p class="warn">${T('readyWarn')}</p>
    ${choose}${web}${install}${app}${save}
  </div>
</div>`,
    { script: 'setup.js', root: '../' },
  );
}

function setupGonePage(lang) {
  const T = translator(lang);
  return page(
    lang,
    T('setupGoneHeading'),
    `<h1>${T('setupGoneHeading')}</h1>
<p>${T('setupGoneText')}</p>`,
    { root: '../' },
  );
}

const plain = html => html.replace(/<[^>]+>/g, '');

function handoffPage(lang, id) {
  const T = translator(lang);
  const { addr } = handoff.peek(id);
  const filename = `delta-chat-backup-${new Date().toISOString().slice(0, 10)}-${addr.split('@')[0]}.tar`;
  // Relative to h/<id>, so the page also works behind a path prefix.
  return page(
    lang,
    T('handoffTitle'),
    `<h1>${T('handoffTitle')}</h1>
<p>${T('handoffText', { addr: esc(addr) })}</p>
<ol class="steps">
  <li><h2>${T('handoffSaveHeading')}</h2>
    <div id="handoff" data-src="${esc(id)}/data" data-filename="${esc(filename)}"
      data-gone="${esc(plain(T('handoffGone')))}" data-failed="${esc(T('handoffFailed'))}" data-loading="${esc(T('handoffLoading'))}">
      <p class="status" hidden>${T('handoffLoading')}</p>
      <p><button class="primary" type="button">${T('handoffSave')}</button></p>
    </div>
    <p class="small">${T('handoffSaveHint')}</p></li>
  <li><h2>${T('handoffRestoreHeading')}</h2>
    <p>${T('handoffRestoreText')}</p></li>
</ol>
<p class="warn">${T('handoffWarn')}</p>`,
    { script: 'handoff.js', root: '../' },
  );
}

function handoffGonePage(lang) {
  const T = translator(lang);
  return page(
    lang,
    T('handoffTitle'),
    `<h1>${T('handoffGoneHeading')}</h1>
<p>${T('handoffGone')}</p>`,
    { root: '../' },
  );
}

// ------------------------------------------------------------------ admin API

function isAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  if (!m) return false;
  return timingSafeEqual(Buffer.from(sha256(m[1])), Buffer.from(sha256(ADMIN_TOKEN)));
}

async function readJson(req, limit = 4096) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error('body too large');
  }
  return body ? JSON.parse(body) : {};
}

function publicInvite(inv) {
  const { hash: _hash, ...rest } = inv;
  return { ...rest, active: isActive(inv) };
}

async function admin(req, res, path) {
  if (!isAdmin(req)) return send(res, 401, JSON.stringify({ error: 'unauthorized' }), 'application/json');
  if (req.method === 'GET' && path === 'api/invites') {
    return send(res, 200, JSON.stringify(invites.map(publicInvite).reverse()), 'application/json');
  }
  if (req.method === 'POST' && path === 'api/invites') {
    const body = await readJson(req);
    const token = randomBytes(18).toString('base64url');
    const days = Math.min(Math.max(Number(body.expiresDays ?? 7), 0), 365);
    const inv = {
      id: randomBytes(6).toString('hex'),
      hash: sha256(token),
      note: String(body.note ?? '').slice(0, 200),
      created: Date.now(),
      expires: days ? Date.now() + days * 86_400_000 : 0,
      usesLeft: Math.min(Math.max(Math.floor(Number(body.uses ?? 1)), 1), 100),
      redeemed: [],
      revoked: false,
    };
    invites.push(inv);
    await persist();
    // The token is only returned here; storage keeps its hash.
    return send(res, 201, JSON.stringify({ ...publicInvite(inv), token }), 'application/json');
  }
  if (req.method === 'POST' && (path === 'api/invites/revoke' || path === 'api/invites/delete')) {
    const body = await readJson(req, 512 * 1024);
    const ids = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);
    const chosen = invites.filter(i => ids.has(i.id));
    if (path === 'api/invites/revoke') {
      for (const inv of chosen) inv.revoked = true;
      await persist();
      return send(res, 200, JSON.stringify({ count: chosen.length }), 'application/json');
    }
    // Queued with the redemptions, so no account is created for an invite while it is deleted.
    const job = redeeming.then(async () => {
      for (const inv of chosen) {
        for (const account of inv.redeemed.filter(r => !r.deleted)) {
          await deleteAccount(account.addr);
          account.deleted = Date.now();
          console.log(`account deleted: ${account.addr}`);
        }
      }
      invites = invites.filter(i => !ids.has(i.id));
      await persist();
    });
    redeeming = job.catch(() => {});
    await job;
    return send(res, 200, JSON.stringify({ count: chosen.length }), 'application/json');
  }
  const m = /^api\/invites\/([0-9a-f]{12})$/.exec(path);
  if (req.method === 'DELETE' && m) {
    const inv = invites.find(i => i.id === m[1]);
    if (!inv) return send(res, 404, '{}', 'application/json');
    inv.revoked = true;
    await persist();
    return send(res, 200, JSON.stringify(publicInvite(inv)), 'application/json');
  }
  // Only addresses from `redeemed` reach the file system, which rules out path traversal.
  const a = /^api\/accounts\/([^/]+)$/.exec(path);
  if (req.method === 'DELETE' && a) {
    const addr = decodeURIComponent(a[1]);
    const account = invites.flatMap(i => i.redeemed).find(r => r.addr === addr && !r.deleted);
    if (!account) return send(res, 404, '{}', 'application/json');
    await deleteAccount(account.addr);
    account.deleted = Date.now();
    await persist();
    console.log(`account deleted: ${account.addr}`);
    return send(res, 200, JSON.stringify(account), 'application/json');
  }
  return send(res, 404, '{}', 'application/json');
}

// ------------------------------------------------------------------ server

const STATIC = {
  'style.css': ['text/css; charset=utf-8', new URL('./public/style.css', import.meta.url)],
  'admin.js': ['text/javascript; charset=utf-8', new URL('./public/admin.js', import.meta.url)],
  'handoff.js': ['text/javascript; charset=utf-8', new URL('./public/handoff.js', import.meta.url)],
  'submit.js': ['text/javascript; charset=utf-8', new URL('./public/submit.js', import.meta.url)],
  'setup.js': ['text/javascript; charset=utf-8', new URL('./public/setup.js', import.meta.url)],
  'lang.js': ['text/javascript; charset=utf-8', new URL('./public/lang.js', import.meta.url)],
  'icon.svg': ['image/svg+xml', new URL('./public/icon.svg', import.meta.url)],
  'fonts/BricolageGrotesque.woff2': ['font/woff2', new URL('./public/fonts/BricolageGrotesque.woff2', import.meta.url)],
  'fonts/OFL-BricolageGrotesque.txt': [
    'text/plain; charset=utf-8',
    new URL('./public/fonts/OFL-BricolageGrotesque.txt', import.meta.url),
  ],
};

/** Content hashes of the static files; a changed file gets a new URL, so its long cache time does no harm. */
const VERSIONS = Object.fromEntries(
  await Promise.all(
    Object.entries(STATIC).map(async ([name, [, file]]) => [name, sha256(await readFile(file)).slice(0, 12)]),
  ),
);
const versioned = name => `${name}?v=${VERSIONS[name]}`;

// Redeeming is serialised so two clicks on one link cannot both create an account.
let redeeming = Promise.resolve();

const server = createServer(async (req, res) => {
  let lang = 'en';
  let setCookie;
  try {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.replace(/^\/+/, '');
    ({ lang, setCookie } = requestLanguage(req, url));
    const html = (status, body) =>
      send(res, status, body, undefined, {
        Vary: 'Accept-Language, Cookie, User-Agent',
        ...(setCookie ? { 'Set-Cookie': setCookie } : {}),
      });
    if (path === 'healthz') return send(res, 200, 'ok', 'text/plain');
    if (STATIC[path]) {
      const [type, file] = STATIC[path];
      res.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS, 'Cache-Control': 'max-age=3600' });
      return res.end(await readFile(file));
    }
    if (path === 'admin') {
      const T = translator(lang);
      if (!ADMIN_TOKEN) return html(404, page(lang, T('notFound'), `<h1>${T('notFound')}</h1>`));
      const messages = Object.fromEntries(
        Object.entries(LANGUAGES).map(([code, m]) => {
          const L = translator(code);
          return [
            code,
            {
              name: m.langName,
              one: L('inviteClosingOne'),
              many: L('inviteClosingMany'),
              text: L('inviteMessage', {
                intro: SITE_NAME ? L('inviteIntroSite', { site: SITE_NAME }) : L('inviteIntro'),
                install: DOWNLOAD_URL,
                create: L('inviteButton'),
                open: L('readyAppButton'),
              }),
            },
          ];
        }),
      );
      return html(
        200,
        page(lang, T('adminTitle'), `<div id="admin" data-messages="${esc(JSON.stringify(messages))}"></div>`, {
          script: 'admin.js',
          switchLanguage: true,
          wide: true,
        }),
      );
    }
    if (path.startsWith('api/')) return admin(req, res, path);
    if (await handoff.api(req, res, path)) return;
    const h = /^h\/([A-Za-z0-9_-]{22})(\/data)?$/.exec(path);
    if (h && !h[2] && req.method === 'GET')
      return handoff.peek(h[1]) ? html(200, handoffPage(lang, h[1])) : html(410, handoffGonePage(lang));
    // The data can be fetched only once, so link previews and prefetching must not reach it with a GET.
    if (h && h[2]) {
      if (req.method !== 'POST') return send(res, 405, '', 'text/plain', { Allow: 'POST' });
      if (!(await handoff.download(h[1], res, SECURITY_HEADERS))) send(res, 410, '', 'text/plain');
      return;
    }
    const s = /^s\/([A-Za-z0-9_-]{22})$/.exec(path);
    if (s && req.method === 'GET') {
      const link = await setup.get(s[1]);
      return link ? html(200, await setupPage(lang, link, req)) : html(410, setupGonePage(lang));
    }

    if (!/^[A-Za-z0-9_-]{24}$/.test(path)) return html(404, invalidPage(lang));
    const hash = sha256(path);
    const inv = invites.find(i => i.hash === hash);
    if (req.method === 'GET')
      return html(
        inv && isActive(inv) ? 200 : 410,
        inv && isActive(inv) ? invitePage(lang, inv, isMobile(req)) : invalidPage(lang),
      );
    if (req.method !== 'POST') return send(res, 405, '');

    let account;
    const job = redeeming.then(async () => {
      if (!inv || !isActive(inv)) return;
      account = await createAccount();
      inv.usesLeft -= 1;
      inv.redeemed.push({ addr: account.addr, at: Date.now() });
      await persist();
    });
    redeeming = job.catch(() => {});
    await job;
    if (!account) return html(410, invalidPage(lang));
    console.log(`invite ${inv.id} redeemed: ${account.addr}`);
    // Post/Redirect/Get: the result survives a reload and leaving the page, e.g. to install the app.
    return send(res, 303, '', 'text/plain', {
      Location: await createSetupLink(account, req),
      ...(setCookie ? { 'Set-Cookie': setCookie } : {}),
    });
  } catch (e) {
    console.error(e);
    const T = translator(lang);
    send(res, 500, page(lang, T('errorTitle'), `<h1>${T('errorHeading')}</h1><p>${T('errorText')}</p>`));
  }
});

await load();
await setup.load();
await mkdir(MAILBOXES_DIR, { recursive: true });
server.listen(PORT, HOST, () =>
  console.log(
    `invite service for ${MAIL_DOMAIN} on http://${HOST}:${PORT}${ADMIN_TOKEN ? '' : ' (admin disabled: no ADMIN_TOKEN)'}`,
  ),
);

// As PID 1 in a container, Node ignores SIGTERM without a handler and is killed after the stop timeout.
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
