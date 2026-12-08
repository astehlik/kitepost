import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inflateStream, zipEntries, zipRead } from '../src/dc/zip.ts';

const poll = new Uint8Array(readFileSync(new URL('../webxdc/poll-1.0.2.xdc', import.meta.url)));

test('lists and reads the files of a webxdc app', async () => {
  const entries = zipEntries(poll);
  assert.deepEqual(entries.map(e => e.name).sort(), ['icon.png', 'index.html', 'manifest.toml']);
  const manifest = entries.find(e => e.name === 'manifest.toml')!;
  const text = new TextDecoder().decode(await zipRead(poll, manifest, inflateStream));
  assert.match(text, /^name = "Poll"$/m);
});

test('stops inflating at the size the directory states', async () => {
  const html = zipEntries(poll).find(e => e.name === 'index.html')!;
  assert.ok(html.method === 8);
  await assert.rejects(zipRead(poll, { ...html, size: 100 }, inflateStream), /larger than stated/);
});

test('rejects what is not a zip archive', () => {
  assert.throws(() => zipEntries(new TextEncoder().encode('not a zip')), /not a zip archive/);
});
