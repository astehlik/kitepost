import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const web = read('../web/src/style.css');
const invite = read('./public/style.css');

/** The custom properties of the first block that `start` matches. */
function colors(css, start) {
  const block = css.slice(css.search(start)).match(/{([^{}]*)}/)[1];
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
}

/** Invite names of the web client's colours. */
const NAMES = {
  bg: 'bg',
  panel: 'card',
  text: 'text',
  muted: 'muted',
  border: 'line',
  accent: 'accent',
  'accent-text': 'on-accent',
  danger: 'danger',
};

test('the invite pages use the colours of the web client', () => {
  for (const [scheme, start] of [
    ['light', /:root\s*{/],
    ['dark', /prefers-color-scheme: dark\)\s*{\s*:root/],
  ]) {
    const own = colors(invite, start);
    const theirs = { ...(scheme === 'dark' ? colors(web, /:root\s*{/) : {}), ...colors(web, start) };
    for (const [name, ownName] of Object.entries(NAMES)) {
      const value = own[ownName] ?? colors(invite, /:root\s*{/)[ownName];
      assert.equal(value, theirs[name], `--${ownName} (${scheme}) differs from --${name} of the web client`);
    }
  }
});

test('the invite pages show the icon of the web client', () => {
  assert.equal(read('./public/icon.svg'), read('../web/public/icon.svg'));
});

test('the invite pages and the landing page use the font file of the web client', () => {
  const font = readFileSync(new URL('../web/src/fonts/BricolageGrotesque.woff2', import.meta.url));
  for (const path of ['./public/fonts/BricolageGrotesque.woff2', '../site/landing/fonts/BricolageGrotesque.woff2'])
    assert.ok(readFileSync(new URL(path, import.meta.url)).equals(font), path);
});
