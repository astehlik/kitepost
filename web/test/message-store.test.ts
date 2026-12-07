import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLOCK, MessageStore } from '../src/dc/message-store.ts';
import type { Message } from '../src/dc/types.ts';
import type { Store } from '../src/store.ts';

function fakeStore() {
  const records = new Map<string, unknown>();
  const store = {
    put: async (id: string, value: unknown) => {
      records.set(id, structuredClone(value));
    },
    delete: async (id: string) => {
      records.delete(id);
    },
    list: async (prefix: string) =>
      [...records]
        .filter(([id]) => id.startsWith(prefix))
        .map(([id, value]) => ({ id, value: structuredClone(value) })),
  };
  return { records, store: store as unknown as Store };
}

const msg = (chatId: string, i: number, text = `m${i}`) =>
  ({
    id: `${i}@x`,
    chatId,
    from: 'self',
    text,
    timestamp: i,
    addedAt: i,
    state: 'sent',
    attachments: [],
    reactions: {},
  }) as Message;

const texts = async (store: Store) => (await MessageStore.load(store)).list.map(m => m.text).sort();

test('fills a chat block by block and reads it back', async () => {
  const { records, store } = fakeStore();
  const ms = MessageStore.empty(store);
  await ms.putAll(Array.from({ length: BLOCK * 2 + 1 }, (_, i) => msg('a', i)));
  await ms.put(msg('b', 0));
  assert.deepEqual([...records.keys()].sort(), ['msgs/a/000000', 'msgs/a/000001', 'msgs/a/000002', 'msgs/b/000000']);
  assert.equal((await MessageStore.load(store)).list.length, BLOCK * 2 + 2);
});

test('replaces and deletes messages in their block', async () => {
  const { records, store } = fakeStore();
  const ms = MessageStore.empty(store);
  await ms.putAll([msg('a', 1), msg('a', 2)]);
  await ms.put(msg('a', 1, 'edited'));
  await ms.delete('a', '2@x');
  assert.deepEqual(await texts(store), ['edited']);
  await ms.delete('a', '1@x');
  assert.equal(records.size, 0);
  await ms.put(msg('a', 3));
  assert.deepEqual(await texts(store), ['m3']);
});

test('keeps the newest state when changes overlap', async () => {
  const { store } = fakeStore();
  const ms = MessageStore.empty(store);
  const writes = [ms.put(msg('a', 1, 'first')), ms.put(msg('a', 1, 'second')), ms.put(msg('a', 2))];
  await Promise.all(writes);
  assert.deepEqual(await texts(store), ['m2', 'second']);
});

test('continues the last block after loading', async () => {
  const { records, store } = fakeStore();
  await MessageStore.empty(store).putAll(Array.from({ length: BLOCK + 5 }, (_, i) => msg('a', i)));
  const { messages } = await MessageStore.load(store);
  await messages.put(msg('a', 1000));
  assert.equal((records.get('msgs/a/000001') as Message[]).length, 6);
  assert.ok(messages.has(msg('a', 1000)));
});

test('deletes a chat without touching chats whose id starts the same', async () => {
  const { records, store } = fakeStore();
  const ms = MessageStore.empty(store);
  await ms.putAll([msg('a', 1), msg('a/b', 2), msg('ab', 3)]);
  await ms.deleteChat('a');
  assert.deepEqual([...records.keys()].sort(), ['msgs/a/b/000000', 'msgs/ab/000000']);
  assert.ok(!ms.has(msg('a', 1)));
});
