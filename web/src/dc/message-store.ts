import type { Store } from '../store';
import type { Message } from './types';

/** Messages per record: one record per message took seconds to read for 200,000 messages. */
export const BLOCK = 100;
const PREFIX = 'msgs/';

/** Keeps each chat's messages in encrypted records of up to BLOCK messages. */
export class MessageStore {
  private blocks = new Map<string, Message[]>();
  /** The record of each message, by `chatId/msgId`. */
  private blockOf = new Map<string, string>();
  /** The newest record per chat, which takes new messages while it has room. */
  private last = new Map<string, { id: string; n: number }>();
  private dirty = new Set<string>();
  private pending?: Promise<void>;
  private chain: Promise<void> = Promise.resolve();

  private readonly store: Store;

  private constructor(store: Store) {
    this.store = store;
  }

  static async load(
    store: Store,
    progress?: (share: number) => void,
  ): Promise<{ messages: MessageStore; list: Message[] }> {
    const ms = new MessageStore(store);
    const list: Message[] = [];
    for (const { id, value } of await store.list<Message[]>(PREFIX, progress)) {
      ms.blocks.set(id, value);
      const slash = id.lastIndexOf('/');
      const chatId = id.slice(PREFIX.length, slash);
      const n = Number(id.slice(slash + 1));
      if (n >= (ms.last.get(chatId)?.n ?? -1)) ms.last.set(chatId, { id, n });
      for (const m of value) {
        ms.blockOf.set(`${m.chatId}/${m.id}`, id);
        list.push(m);
      }
    }
    return { messages: ms, list };
  }

  static empty(store: Store) {
    return new MessageStore(store);
  }

  has(m: Pick<Message, 'chatId' | 'id'>) {
    return this.blockOf.has(`${m.chatId}/${m.id}`);
  }

  /** Adds or replaces `m`; resolves once its record is written. */
  put(m: Message): Promise<void> {
    return this.save(this.place(m));
  }

  /** Like put() for many messages, with one write per record. */
  putAll(list: Message[]): Promise<void> {
    const ids = new Set(list.map(m => this.place(m)));
    return Promise.all([...ids].map(id => this.save(id))).then(() => undefined);
  }

  delete(chatId: string, msgId: string): Promise<void> {
    const key = `${chatId}/${msgId}`;
    const id = this.blockOf.get(key);
    if (!id) return Promise.resolve();
    this.blockOf.delete(key);
    this.blocks.set(
      id,
      this.blocks.get(id)!.filter(m => m.id !== msgId),
    );
    return this.save(id);
  }

  deleteChat(chatId: string): Promise<void> {
    const prefix = `${PREFIX}${chatId}/`;
    const ids = [...this.blocks.keys()].filter(id => id.startsWith(prefix) && !id.slice(prefix.length).includes('/'));
    for (const id of ids) {
      for (const m of this.blocks.get(id)!) this.blockOf.delete(`${chatId}/${m.id}`);
      this.blocks.set(id, []);
    }
    this.last.delete(chatId);
    return Promise.all(ids.map(id => this.save(id))).then(() => undefined);
  }

  private place(m: Message): string {
    const key = `${m.chatId}/${m.id}`;
    let id = this.blockOf.get(key);
    if (id) {
      const block = this.blocks.get(id)!;
      block[block.findIndex(x => x.id === m.id)] = m;
      return id;
    }
    let last = this.last.get(m.chatId);
    const room = last && this.blocks.get(last.id);
    if (!last || !room || room.length >= BLOCK) {
      const n = (last?.n ?? -1) + 1;
      last = { id: `${PREFIX}${m.chatId}/${String(n).padStart(6, '0')}`, n };
      this.last.set(m.chatId, last);
      this.blocks.set(last.id, []);
    }
    id = last.id;
    this.blocks.get(id)!.push(m);
    this.blockOf.set(key, id);
    return id;
  }

  /** Writes the changed records one batch after another, so that an older state never overwrites a newer one. */
  private save(id: string): Promise<void> {
    this.dirty.add(id);
    if (!this.pending) {
      const run = this.chain.then(() => {
        this.pending = undefined;
        const ids = [...this.dirty];
        this.dirty.clear();
        return Promise.all(
          ids.map(id => {
            const block = this.blocks.get(id) ?? [];
            if (block.length) return this.store.put(id, block);
            this.blocks.delete(id);
            return this.store.delete(id);
          }),
        ).then(() => undefined);
      });
      this.chain = run.catch(() => undefined);
      this.pending = run;
    }
    return this.pending;
  }
}
