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
import { sanitiseLocations, type V3FileLocation } from './locations';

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

/** IndexedDB `inflight-v3-files`, or null where the page has no IndexedDB. Each call fails soft. */
export function indexedDbBackend(): KeyValueBackend | null {
  if (typeof indexedDB === 'undefined') return null;
  let db: Promise<IDBDatabase | null> | null = null;
  const open = () => db ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(FILES_DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(FILES_STORE)) req.result.createObjectStore(FILES_STORE); };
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
    try { return await request(act(database.transaction(FILES_STORE, mode).objectStore(FILES_STORE))); } catch { return undefined; }
  };
  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    put: async (key, value) => { await run('readwrite', (store) => store.put(value, key)); },
    remove: async (key) => { await run('readwrite', (store) => store.delete(key)); },
  };
}

export interface LocationStore {
  /** The project's photo locations; none for a project kept before locations (or on the web). */
  read(projectId: string): Promise<V3FileLocation[]>;
  /** Queue the project's whole list (coalesced per project). */
  write(projectId: string, files: readonly V3FileLocation[]): void;
  flush(): Promise<void>;
  remove(projectId: string): Promise<void>;
}

export function openLocationStore(backend: KeyValueBackend | null = indexedDbBackend()): LocationStore {
  const pending = new Map<string, V3FileLocation[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = async () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const batch = [...pending.entries()];
    pending.clear();
    if (!backend) return;
    for (const [id, files] of batch) {
      try { await backend.put(id, { files }); } catch { /* storage refused: the project just does not remember where */ }
    }
  };
  return {
    async read(projectId) {
      const queued = pending.get(projectId);
      if (queued) return [...queued];
      if (!backend) return [];
      try {
        const value = await backend.get(projectId);
        return sanitiseLocations(value && typeof value === 'object' ? (value as { files?: unknown }).files : undefined);
      } catch {
        return [];
      }
    },
    write(projectId, files) {
      pending.set(projectId, [...files]);
      if (!timer) timer = setTimeout(() => { void flush(); }, WRITE_DELAY_MS);
    },
    flush,
    async remove(projectId) {
      pending.delete(projectId);
      try { await backend?.remove(projectId); } catch { /* nothing to forget */ }
    },
  };
}
