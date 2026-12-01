/**
 * What the person decided, kept between sessions in IndexedDB `inflight-v3`: decision, rating, pick, recipe and strength
 * per file, keyed by name + size + last-modified. Never the file or its pixels. Every call fails soft: without storage
 * (private window, blocked site data) V3 still works, it just does not remember.
 *
 * On the desktop app a project also keeps where its photos are (`openLocationStore`, IndexedDB `inflight-v3-files`, one
 * list of paths per project), so reopening it reads them again. A separate database, so the decisions above are stored
 * exactly as before and older projects (which have no list) still open.
 */
import { sanitisePersisted, type PersistedPhoto } from './helpers';
import { sanitiseDropped, sanitiseLocations, type V3ProjectFiles } from './locations';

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

/** The few calls the location store needs; IndexedDB in the app, a Map in tests. */
export interface KeyValueBackend {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

const FILES_DB = 'inflight-v3-files';
const FILES_STORE = 'projects';

/**
 * IndexedDB `inflight-v3-files` (or another small V3 database with one store of the same shape, such as Share's
 * `inflight-v3-share` or the browser's kept file handles in `inflight-v3-handles`), or null where the page has no
 * IndexedDB. Each call fails soft.
 */
export function indexedDbBackend(dbName = FILES_DB, storeName = FILES_STORE): KeyValueBackend | null {
  if (typeof indexedDB === 'undefined') return null;
  let db: Promise<IDBDatabase | null> | null = null;
  const open = () => db ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  const run = async <T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
    const database = await open();
    if (!database) return undefined;
    try { return await request(act(database.transaction(storeName, mode).objectStore(storeName))); } catch { return undefined; }
  };
  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    put: async (key, value) => { await run('readwrite', (store) => store.put(value, key)); },
    remove: async (key) => { await run('readwrite', (store) => store.delete(key)); },
  };
}

export interface LocationStore {
  /** The project's photo locations and dropped-in count; none for a project kept before locations (or on the web). */
  read(projectId: string): Promise<V3ProjectFiles>;
  /** Queue the project's whole record (coalesced per project). */
  write(projectId: string, entry: V3ProjectFiles): void;
  flush(): Promise<void>;
  remove(projectId: string): Promise<void>;
}

export function openLocationStore(backend: KeyValueBackend | null = indexedDbBackend()): LocationStore {
  const pending = new Map<string, V3ProjectFiles>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = async () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const batch = [...pending.entries()];
    pending.clear();
    if (!backend) return;
    for (const [id, entry] of batch) {
      try { await backend.put(id, entry); } catch { /* storage refused: the project just does not remember where */ }
    }
  };
  return {
    async read(projectId) {
      const queued = pending.get(projectId);
      if (queued) return { files: [...queued.files], dropped: [...queued.dropped] };
      if (!backend) return { files: [], dropped: [] };
      try {
        const value = (await backend.get(projectId)) as { files?: unknown; dropped?: unknown } | null | undefined;
        const stored = value && typeof value === 'object' ? value : {};
        return { files: sanitiseLocations(stored.files), dropped: sanitiseDropped(stored.dropped) };
      } catch {
        return { files: [], dropped: [] };
      }
    },
    write(projectId, entry) {
      pending.set(projectId, { files: [...entry.files], dropped: [...entry.dropped] });
      if (!timer) timer = setTimeout(() => { void flush(); }, WRITE_DELAY_MS);
    },
    flush,
    async remove(projectId) {
      pending.delete(projectId);
      try { await backend?.remove(projectId); } catch { /* nothing to forget */ }
    },
  };
}
