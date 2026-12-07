import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NoRelayReachable, onFirstWorkingRelay } from '../src/dc/autorelay.ts';

const hosts = ['a', 'b', 'c', 'd', 'e', 'f'];
const tick = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('uses the reachable relay that answers first', async () => {
  const delays: Record<string, number> = { a: 40, b: 5, c: 30, d: 20, e: 50, f: 60 };
  const used: string[] = [];
  const result = await onFirstWorkingRelay(
    hosts,
    async h => {
      await tick(delays[h]);
      if (h === 'b') throw new Error('down');
    },
    async h => {
      used.push(h);
      return h;
    },
    { concurrency: 6 },
  );
  assert.equal(result, 'd');
  assert.deepEqual(used, ['d']);
});

test('tries the next reachable relay when the account cannot be created', async () => {
  const used: string[] = [];
  const result = await onFirstWorkingRelay(
    ['a', 'b', 'c'],
    async h => {
      await tick(h === 'a' ? 1 : 20);
    },
    async h => {
      used.push(h);
      if (h === 'a') throw new Error('registration closed');
      return h;
    },
    { concurrency: 3 },
  );
  assert.equal(used[0], 'a');
  assert.equal(result, used[1]);
});

test('reports the last refusal, or that no relay answered', async () => {
  await assert.rejects(
    onFirstWorkingRelay(
      hosts,
      async () => {},
      async () => {
        throw new Error('refused');
      },
    ),
    /refused/,
  );
  await assert.rejects(
    onFirstWorkingRelay(
      hosts,
      async () => {
        throw new Error('down');
      },
      async h => h,
    ),
    NoRelayReachable,
  );
  await assert.rejects(
    onFirstWorkingRelay(
      [],
      async () => {},
      async h => h,
    ),
    NoRelayReachable,
  );
});

test('probes at most `concurrency` relays at once and stops after a success', async () => {
  let running = 0;
  let peak = 0;
  const probed: string[] = [];
  await onFirstWorkingRelay(
    hosts,
    async h => {
      probed.push(h);
      peak = Math.max(peak, ++running);
      await tick(5);
      running--;
      if (h !== 'c') throw new Error('down');
    },
    async h => h,
    { concurrency: 2, random: () => 0.999 },
  );
  assert.equal(peak, 2);
  await tick(20);
  assert.ok(!probed.includes('f'), probed.join());
});
