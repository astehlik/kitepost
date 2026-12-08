import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bEncode,
  callSeconds,
  callState,
  iceServersFromMetadata,
  RINGING_MS,
  type CallMessage,
} from '../src/dc/calls.ts';
import type { CallInfo } from '../src/dc/types.ts';

const NOW = 1_800_000_000_000;

function call(from: string, call: Partial<CallInfo> = {}, age = 0): CallMessage {
  return {
    id: 'a@b',
    chatId: 'c',
    from,
    text: '',
    timestamp: NOW - age,
    state: 'received',
    attachments: [],
    reactions: {},
    call: { video: false, ...call },
  };
}

test('incoming calls ring until they are stale, accepted, declined or canceled', () => {
  assert.equal(callState(call('fp'), NOW), 'alerting');
  assert.equal(callState(call('fp', {}, RINGING_MS), NOW), 'missed');
  assert.equal(callState(call('fp', { acceptedAt: NOW }), NOW), 'active');
  assert.equal(callState(call('fp', { acceptedAt: NOW, endedAt: NOW + 5000 }), NOW), 'completed');
  assert.equal(callState(call('fp', { endedAt: NOW }), NOW), 'declined');
  assert.equal(callState(call('fp', { endedAt: NOW, canceled: true }), NOW), 'missed');
});

test('outgoing calls that nobody accepted count as declined, own cancels as canceled', () => {
  assert.equal(callState(call('self'), NOW), 'alerting');
  assert.equal(callState(call('self', {}, RINGING_MS), NOW), 'declined');
  assert.equal(callState(call('self', { endedAt: NOW }), NOW), 'declined');
  assert.equal(callState(call('self', { endedAt: NOW, canceled: true }), NOW), 'canceled');
  assert.equal(callState(call('self', { acceptedAt: NOW }, RINGING_MS * 2), NOW), 'active');
});

test('an accepted and ended call lasts at least a second', () => {
  assert.equal(callSeconds({ video: false, acceptedAt: NOW, endedAt: NOW }), 1);
  assert.equal(callSeconds({ video: false, acceptedAt: NOW, endedAt: NOW + 61_400 }), 61);
  assert.equal(callSeconds({ video: false, acceptedAt: NOW }), 0);
});

test('parses the TURN server from IMAP METADATA like core', () => {
  assert.deepEqual(iceServersFromMetadata('example.com:3478:1758650868:8Dqkyyu11MVESBqjbIylmB06rv8='), {
    expires: 1758650868000,
    servers: [{ urls: ['turn:example.com:3478'], username: '1758650868', credential: '8Dqkyyu11MVESBqjbIylmB06rv8=' }],
  });
  assert.equal(iceServersFromMetadata('example.com:3478'), undefined);
});

test('encodes header values as one UTF-8 encoded word like core', () => {
  assert.equal(bEncode('v=0\r\nä'), '=?utf-8?B?dj0wDQrDpA==?=');
});
