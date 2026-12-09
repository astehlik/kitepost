import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedRelays, policyUrl, relayAllowed } from '../src/net/policy.ts';

test('matches hosts like the bridge', () => {
  const policy = { hosts: ['chat.example.org', '*.example.net'] };
  assert.ok(relayAllowed(policy, 'chat.example.org'));
  assert.ok(relayAllowed(policy, 'Chat.Example.org'));
  assert.ok(relayAllowed(policy, 'a.example.net'));
  assert.ok(!relayAllowed(policy, 'example.net'));
  assert.ok(!relayAllowed(policy, 'nine.testrun.org'));
  assert.ok(relayAllowed({ hosts: [] }, 'nine.testrun.org'));
  assert.ok(relayAllowed(undefined, 'nine.testrun.org'));
});

test('offers a choice only for plain host lists', () => {
  assert.deepEqual(fixedRelays({ hosts: ['a.org', 'b.org'] }), ['a.org', 'b.org']);
  assert.equal(fixedRelays({ hosts: ['a.org', '*.b.org'] }), undefined);
  assert.equal(fixedRelays({ hosts: [] }), undefined);
  assert.equal(fixedRelays(undefined), undefined);
});

test('finds the policy next to the bridge', () => {
  assert.equal(policyUrl('../bridge', 'https://chat.example.org/app/'), 'https://chat.example.org/bridge/policy');
  assert.equal(policyUrl('wss://b.example.org/ws/', 'https://x.org/app/'), 'https://b.example.org/ws/policy');
  assert.equal(
    policyUrl('ws://127.0.0.1:8099/bridge?x=1', 'http://127.0.0.1:8099/'),
    'http://127.0.0.1:8099/bridge/policy',
  );
});
