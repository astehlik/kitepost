import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaHeaders, mediaInfo } from '../src/dc/media-headers.ts';

test('voice messages send Chat-Voice-Message and Chat-Duration like core', () => {
  assert.deepEqual(mediaHeaders({ mime: 'audio/ogg', voice: true, duration: 1234.4 }), [
    { name: 'Chat-Voice-Message', value: '1', kind: 'raw' },
    { name: 'Chat-Duration', value: '1234', kind: 'raw' },
  ]);
  assert.deepEqual(mediaHeaders({ mime: 'video/webm', voice: true, duration: 500 }), [
    { name: 'Chat-Duration', value: '500', kind: 'raw' },
  ]);
  assert.deepEqual(mediaHeaders({ mime: 'image/png', voice: true, duration: 500 }), []);
  assert.deepEqual(mediaHeaders({ mime: 'audio/mpeg' }), []);
});

test('received headers apply only to a single audio or video attachment', () => {
  const voice = { 'chat-voice-message': '1', 'chat-duration': '4200' };
  assert.deepEqual(mediaInfo([{ mime: 'audio/aac' }], voice), [{ mime: 'audio/aac', voice: true, duration: 4200 }]);
  assert.deepEqual(mediaInfo([{ mime: 'video/mp4' }], voice), [
    { mime: 'video/mp4', voice: undefined, duration: 4200 },
  ]);
  assert.deepEqual(mediaInfo([{ mime: 'image/png' }], voice), [{ mime: 'image/png' }]);
  assert.deepEqual(mediaInfo([{ mime: 'audio/aac' }, { mime: 'audio/aac' }], voice), [
    { mime: 'audio/aac' },
    { mime: 'audio/aac' },
  ]);
  assert.deepEqual(mediaInfo([{ mime: 'audio/aac' }], { 'chat-duration': String(25 * 3600 * 1000) }), [
    { mime: 'audio/aac', voice: undefined, duration: undefined },
  ]);
});
