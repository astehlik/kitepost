import { t } from './i18n';
// Encrypted key-value store on IndexedDB. Every record is AES-256-GCM encrypted with a
// non-extractable key derived from the user's passphrase, so profile data at rest is
// unreadable without it.

const DB_NAME = 'postmaennche';
/** The database of builds before the rename to Postmännche, moved by migrate(). */
const OLD_DB_NAME = 'kitepost';
const PBKDF2_ITERATIONS = 600_000;
/** Sealed into every profile at creation, so it keeps the old name. */
const VERIFIER = 'kitepost-verifier-v1';
const MIGRATE_BATCH = 50;
const REMEMBERED = 'remembered-key';

interface Sealed {
  iv: Uint8Array;
  ct: ArrayBuffer;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function openOldDb(): Promise<IDBDatabase | undefined> {
  const r = indexedDB.open(OLD_DB_NAME, 1);
  // Aborting the upgrade keeps open() from creating the database when it does not exist.
  r.onupgradeneeded = () => r.transaction?.abort();
  return req(r).catch(() => undefined);
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Copies the profile from the old database in batches and the salt last, so an interrupted copy
 * repeats at the next start; the old database is deleted once the salt is copied.
 */
async function migrate(db: IDBDatabase) {
  if ((await req(db.transaction('meta').objectStore('meta').get('salt'))) !== undefined) {
    indexedDB.deleteDatabase(OLD_DB_NAME);
    return;
  }
  const old = await openOldDb();
  if (!old) return;
  try {
    const meta = old.transaction('meta').objectStore('meta');
    const [metaKeys, metaValues] = await Promise.all([req(meta.getAllKeys()), req(meta.getAll())]);
    if (!metaKeys.includes('salt')) return;
    let range: IDBKeyRange | undefined;
    for (;;) {
      const records = old.transaction('records').objectStore('records');
      const [keys, values] = await Promise.all([
        req(records.getAllKeys(range, MIGRATE_BATCH)),
        req(records.getAll(range, MIGRATE_BATCH)),
      ]);
      if (keys.length === 0) break;
      const tx = db.transaction('records', 'readwrite');
      keys.forEach((key, i) => tx.objectStore('records').put(values[i], key));
      await done(tx);
      range = IDBKeyRange.lowerBound(keys.at(-1), true);
    }
    const tx = db.transaction('meta', 'readwrite');
    metaKeys.forEach((key, i) => {
      if (key !== 'salt') tx.objectStore('meta').put(metaValues[i], key);
    });
    tx.objectStore('meta').put(metaValues[metaKeys.indexOf('salt')], 'salt');
    await done(tx);
  } finally {
    old.close();
  }
  indexedDB.deleteDatabase(OLD_DB_NAME);
}

let migrated: Promise<void> | undefined;

async function openDb(): Promise<IDBDatabase> {
  const db = await openNewDb();
  migrated ??= migrate(db).catch((e: unknown) => {
    migrated = undefined;
    throw e;
  });
  try {
    await migrated;
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

function openNewDb(): Promise<IDBDatabase> {
  const r = indexedDB.open(DB_NAME, 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('meta');
    r.result.createObjectStore('records');
  };
  return req(r).then(db => {
    // Another tab deletes the profile, which waits until every connection is closed.
    db.onversionchange = () => {
      db.close();
      location.reload();
    };
    return db;
  });
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function seal(key: CryptoKey, value: unknown, aad: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
    key,
    data,
  );
  return { iv, ct };
}

async function sealBytes(key: CryptoKey, data: Uint8Array, aad: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
    key,
    data as BufferSource,
  );
  return { iv, ct };
}

async function unsealBytes(key: CryptoKey, sealed: Sealed, aad: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: sealed.iv as BufferSource, additionalData: new TextEncoder().encode(aad) },
      key,
      sealed.ct,
    ),
  );
}

async function unseal<T>(key: CryptoKey, sealed: Sealed, aad: string): Promise<T> {
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: sealed.iv as BufferSource, additionalData: new TextEncoder().encode(aad) },
    key,
    sealed.ct,
  );
  return JSON.parse(new TextDecoder().decode(pt));
}

export class Store {
  private writes = new Set<Promise<void>>();

  private constructor(
    private db: IDBDatabase,
    private key: CryptoKey,
  ) {}

  static async exists(): Promise<boolean> {
    const db = await openDb();
    try {
      const salt = await req(db.transaction('meta').objectStore('meta').get('salt'));
      return salt !== undefined;
    } finally {
      db.close();
    }
  }

  static async create(passphrase: string): Promise<Store> {
    const db = await openDb();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(passphrase, salt);
    const verifier = await seal(key, VERIFIER, 'verifier');
    const tx = db.transaction(['meta', 'records'], 'readwrite');
    tx.objectStore('records').clear();
    tx.objectStore('meta').delete(REMEMBERED);
    tx.objectStore('meta').put(salt, 'salt');
    tx.objectStore('meta').put(verifier, 'verifier');
    await done(tx);
    return new Store(db, key);
  }

  /**
   * Opens the store with a key kept by remember(). The key stays non-extractable, but anyone
   * with access to this browser profile can use it, so this is opt-in.
   */
  static async unlockRemembered(): Promise<Store | undefined> {
    const db = await openDb();
    const meta = db.transaction('meta').objectStore('meta');
    const [key, verifier] = await Promise.all([req(meta.get(REMEMBERED)), req(meta.get('verifier'))]);
    try {
      if (key instanceof CryptoKey && (await unseal(key, verifier, 'verifier')) === VERIFIER) return new Store(db, key);
    } catch {
      // A key from an older profile no longer fits.
    }
    db.close();
    return undefined;
  }

  async remember() {
    await req(this.db.transaction('meta', 'readwrite').objectStore('meta').put(this.key, REMEMBERED));
  }

  async forget() {
    await req(this.db.transaction('meta', 'readwrite').objectStore('meta').delete(REMEMBERED));
  }

  async isRemembered(): Promise<boolean> {
    return (await req(this.db.transaction('meta').objectStore('meta').get(REMEMBERED))) !== undefined;
  }

  static async unlock(passphrase: string): Promise<Store> {
    const db = await openDb();
    const meta = db.transaction('meta').objectStore('meta');
    const salt = await req(meta.get('salt'));
    const verifier = await req(meta.get('verifier'));
    const key = await deriveKey(passphrase, salt);
    try {
      if ((await unseal(key, verifier, 'verifier')) !== VERIFIER) throw new Error();
    } catch {
      db.close();
      throw new Error(t('unlock.wrong'));
    }
    return new Store(db, key);
  }

  /** `blocked` runs while a tab without a `versionchange` handler, an older build, keeps the database open. */
  static async destroy(blocked: () => void) {
    const r = indexedDB.deleteDatabase(DB_NAME);
    r.onblocked = blocked;
    await req(r);
  }

  put(id: string, value: unknown): Promise<void> {
    return this.write(id, () => seal(this.key, value, id));
  }

  /** Stores bytes as they are, without the JSON encoding of put(). */
  putBytes(id: string, data: Uint8Array): Promise<void> {
    return this.write(id, () => sealBytes(this.key, data, id));
  }

  private write(id: string, sealed: () => Promise<Sealed>): Promise<void> {
    const write = (async () => {
      const value = await sealed();
      await req(this.db.transaction('records', 'readwrite').objectStore('records').put(value, id));
    })();
    this.writes.add(write);
    void write.catch(() => undefined).finally(() => this.writes.delete(write));
    return write;
  }

  /** Resolves when the writes started so far have finished. */
  async settled() {
    await Promise.allSettled(this.writes);
  }

  async delete(id: string) {
    await req(this.db.transaction('records', 'readwrite').objectStore('records').delete(id));
  }

  /** Deletes all records whose id starts with `prefix`. */
  async deleteAll(prefix: string) {
    await req(
      this.db
        .transaction('records', 'readwrite')
        .objectStore('records')
        .delete(IDBKeyRange.bound(prefix, `${prefix}￿`)),
    );
  }

  /** Returns all records whose id starts with `prefix`; `progress` gets the share decrypted so far, at most every 1000 records. */
  async list<T>(prefix: string, progress?: (share: number) => void): Promise<{ id: string; value: T }[]> {
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
    const store = this.db.transaction('records').objectStore('records');
    const [ids, values] = await Promise.all([req(store.getAllKeys(range)), req(store.getAll(range))]);
    let done = 0;
    return Promise.all(
      ids.map(async (key, i) => {
        const id = key as string;
        const value = await unseal<T>(this.key, values[i], id);
        if (progress && ++done % 1000 === 0) progress(done / ids.length);
        return { id, value };
      }),
    );
  }

  /** The ids of all records whose id starts with `prefix`, without reading them. */
  async keys(prefix: string): Promise<string[]> {
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
    return (await req(this.db.transaction('records').objectStore('records').getAllKeys(range))).map(String);
  }

  async getBytes(id: string): Promise<Uint8Array | undefined> {
    const sealed = await req(this.db.transaction('records').objectStore('records').get(id));
    return sealed === undefined ? undefined : unsealBytes(this.key, sealed, id);
  }

  async get<T>(id: string): Promise<T | undefined> {
    const sealed = await req(this.db.transaction('records').objectStore('records').get(id));
    return sealed === undefined ? undefined : unseal<T>(this.key, sealed, id);
  }

  close() {
    this.db.close();
  }
}
