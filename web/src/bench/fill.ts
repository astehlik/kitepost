// Only in `vite build --mode bench`: fills the existing profile with generated chats for e2e/test_bench.py.
import { toBase64 } from '../dc/base64';
import { DcClient } from '../dc/client';
import { storeAttachment } from '../dc/files';
import { MessageStore } from '../dc/message-store';
import type { Attachment, Chat, Contact, Message } from '../dc/types';
import { Store } from '../store';
import { generateKeypair, initCore } from '../wasm';

export interface FillOptions {
  passphrase: string;
  chats: number;
  messages: number;
  /** Share of the messages in the first chat, the one the benchmark opens. */
  longest: number;
  images: number;
}

const WORDS =
  'the of and to in is you that it he was for on are as with his they at be this have from or one had by word but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first been call who oil its now find long down day did get come made may part 😀 👍 🎉'.split(
    ' ',
  );

/** A deterministic generator, so that every run measures the same profile. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

async function photo(rnd: () => number, width: number, height: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d')!;
  for (let y = 0; y < height; y += 40) {
    for (let x = 0; x < width; x += 40) {
      g.fillStyle = `hsl(${Math.floor(rnd() * 360)} 60% ${30 + Math.floor(rnd() * 40)}%)`;
      g.fillRect(x, y, 40, 40);
    }
  }
  // Noise, so that the JPEG is about as large as a phone photo.
  const pixels = g.getImageData(0, 0, width, height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const n = (rnd() - 0.5) * 80;
    pixels.data[i] += n;
    pixels.data[i + 1] += n;
    pixels.data[i + 2] += n;
  }
  g.putImageData(pixels, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
}

async function inBatches<T>(items: T[], job: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += 200) await Promise.all(items.slice(i, i + 200).map(job));
}

async function fill(o: FillOptions) {
  const started = performance.now();
  const store = await Store.unlock(o.passphrase);
  const rnd = random(1);
  await initCore();
  // Real keys, because importing a backup identifies contacts by them.
  const contacts: Contact[] = Array.from({ length: o.chats }, (_, i) => {
    const addr = `bench${i}@bench.invalid`;
    const keys = generateKeypair(addr, [addr]);
    return {
      fingerprint: keys.fingerprint,
      addr,
      name: `Bench contact ${i + 1}`,
      publicKey: keys.public,
      relays: [],
      verified: true,
      blocked: false,
    };
  });
  const now = Date.now();
  const chats: Chat[] = contacts.map((c, i) => ({
    id: `bench-chat-${i}`,
    type: 'single',
    name: c.name,
    contact: c.fingerprint,
    members: [c.fingerprint],
    isRequest: false,
    left: false,
    lastActivity: now - i * 60_000,
    createdAt: now - 365 * 86_400_000,
    unread: 0,
  }));

  const sizes = [
    [1600, 1200],
    [1200, 1600],
    [1920, 1080],
  ];
  const longest = Math.round(o.messages * o.longest);
  const messages: Message[] = [];
  let images = 0;
  for (let i = 0; i < o.messages; i++) {
    const chat = i < longest ? 0 : 1 + Math.floor(rnd() * (o.chats - 1));
    const from = rnd() < 0.5 ? 'self' : contacts[chat].fingerprint;
    const text = Array.from(
      { length: 3 + Math.floor(rnd() ** 3 * 60) },
      () => WORDS[Math.floor(rnd() * WORDS.length)],
    ).join(' ');
    const attachments: Attachment[] = [];
    // Spread over the whole profile, so that the opened chat holds its share of them.
    if (images < o.images && rnd() < o.images / o.messages) {
      // A new photo every time: export stores identical files only once.
      const n = images++ % sizes.length;
      attachments.push(
        await storeAttachment(store, {
          filename: `IMG_${1000 + images}.jpg`,
          mime: 'image/jpeg',
          data_b64: toBase64(await photo(rnd, sizes[n][0], sizes[n][1])),
          width: sizes[n][0],
          height: sizes[n][1],
        }),
      );
    }
    const age = (o.messages - i) * 60_000;
    messages.push({
      id: `bench-${i}@bench.invalid`,
      chatId: chats[chat].id,
      from,
      text: attachments.length && rnd() < 0.7 ? '' : text,
      timestamp: chats[chat].lastActivity - age,
      addedAt: chats[chat].lastActivity - age,
      state: from === 'self' ? 'read' : 'received',
      attachments,
      reactions: {},
    });
  }
  await inBatches(contacts, c => store.put(`contact/${c.fingerprint}`, c));
  await inBatches(chats, c => store.put(`chat/${c.id}`, c));
  await MessageStore.empty(store).putAll(messages);
  await store.settled();
  store.close();
  const newest = (chat: Chat) => messages.findLast(m => m.chatId === chat.id)!.id;
  const other = chats[chats.length - 1];
  return {
    seconds: Math.round(performance.now() - started) / 1000,
    images,
    longest,
    firstChat: chats[0].name,
    firstNewest: newest(chats[0]),
    otherChat: other.name,
    otherNewest: newest(other),
  };
}

/** The phases of unlocking, measured one after another; the loaded client stays for heap measurements. */
async function unlockPhases(passphrase: string) {
  const s = (since: number) => Math.round(performance.now() - since) / 1000;
  let t = performance.now();
  const store = await Store.unlock(passphrase);
  const derive = s(t);
  t = performance.now();
  const { list } = await MessageStore.load(store);
  const messages = s(t);
  t = performance.now();
  const client = await DcClient.load(store);
  const load = s(t);
  (window as unknown as { benchClient: unknown }).benchClient = client;
  return { count: list.length, derive_s: derive, messages_s: messages, load_s: load };
}

Object.assign(window, { fillProfile: fill, unlockPhases });
