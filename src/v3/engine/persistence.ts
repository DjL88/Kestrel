/**
 * What the person decided, kept between sessions in IndexedDB `inflight-v3`: decision, rating, pick, recipe and strength
 * per file, keyed by name + size + last-modified. Never the file or its pixels. Every call fails soft: without storage
 * (private window, blocked site data) V3 still works, it just does not remember.
 */
import { sanitisePersisted, type PersistedPhoto } from './helpers';

const DB_NAME = 'inflight-v3';
const STORE = 'photos';
const WRITE_DELAY_MS = 400;

export interface PhotoStore {
  read(key: string): Promise<PersistedPhoto | null>;
  /** Queue a write (coalesced per key). */
  write(key: string, value: PersistedPhoto): void;
  /** Write anything queued now. */
  flush(): Promise<void>;
  close(): void;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function openPhotoStore(): PhotoStore {
  let db: Promise<IDBDatabase | null> | null = null;
  const pending = new Map<string, PersistedPhoto>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const open = (): Promise<IDBDatabase | null> => {
    if (db) return db;
    db = new Promise<IDBDatabase | null>((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return db;
  };

  const flush = async () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!pending.size) return;
    const batch = [...pending.entries()];
    pending.clear();
    const database = await open();
    if (!database) return;
    try {
      const tx = database.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const [key, value] of batch) store.put(value, key);
      await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve(); });
    } catch {
      // Storage refused (quota, closed database): the session carries on without remembering.
    }
  };

  return {
    async read(key) {
      const database = await open();
      if (!database) return null;
      try {
        const value = await request(database.transaction(STORE, 'readonly').objectStore(STORE).get(key));
        return sanitisePersisted(value);
      } catch {
        return null;
      }
    },
    write(key, value) {
      pending.set(key, value);
      if (!timer) timer = setTimeout(() => { void flush(); }, WRITE_DELAY_MS);
    },
    flush,
    close() {
      void flush().then(() => open()).then((database) => database?.close()).catch(() => undefined);
    },
  };
}
