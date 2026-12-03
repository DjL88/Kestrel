/**
 * What the person decided, kept between sessions in IndexedDB `inflight-v3`: decision, rating, pick, recipe and strength
 * per file, keyed by name + size + last-modified. Never the file or its pixels. If storage refuses a write, working
 * values stay queued in memory and the app reports the failure until the IndexedDB transaction commits.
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

export type PhotoSaveState = 'saved' | 'saving' | 'failed';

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

export function openPhotoStore(onSaveState: (state: PhotoSaveState) => void = () => undefined): PhotoStore {
  let db: Promise<IDBDatabase | null> | null = null;
  const pending = new Map<string, PersistedPhoto>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let state: PhotoSaveState | null = null;
  const mark = (next: PhotoSaveState) => {
    if (state === next) return;
    state = next;
    onSaveState(next);
  };

  const open = (): Promise<IDBDatabase | null> => {
    if (db) return db;
    const opening = new Promise<IDBDatabase | null>((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const req = indexedDB.open(DB_NAME, 1);
        let blocked = false;
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
        };
        req.onsuccess = () => {
          const database = req.result;
          if (blocked) { database.close(); return; }
          const release = () => { if (db === opening) db = null; };
          database.onversionchange = () => { database.close(); release(); };
          database.onclose = release;
          resolve(database);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => { blocked = true; resolve(null); };
      } catch {
        resolve(null);
      }
    });
    db = opening;
    void opening.then((result) => { if (!result && db === opening) db = null; });
    return opening;
  };

  const flush = (): Promise<void> => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (running) return running;
    if (!pending.size) return Promise.resolve();
    running = (async () => {
      mark('saving');
      // Keep each value pending until its whole transaction completes. A newer write to the same key must survive
      // whichever way the in-flight batch finishes, and an overlapping flush must never issue an older transaction.
      while (pending.size) {
        const batch = [...pending.entries()];
        const handle = open();
        const database = await handle;
        if (!database) { mark('failed'); return; }
        try {
          const tx = database.transaction(STORE, 'readwrite', { durability: 'strict' });
          const committed = new Promise<boolean>((resolve) => {
            tx.oncomplete = () => resolve(true);
            tx.onabort = () => resolve(false);
          });
          try {
            const store = tx.objectStore(STORE);
            for (const [key, value] of batch) store.put(value, key);
          } catch {
            // Abort the entire batch even if a synchronous put failure follows other accepted requests.
            tx.abort();
          }
          if (!await committed) throw new Error('Photo changes were not committed');
        } catch {
          // Retry can reopen a connection that was closed unexpectedly or whose opening was blocked.
          if (db === handle) { db = null; database.close(); }
          mark('failed');
          return;
        }
        for (const [key, value] of batch) if (pending.get(key) === value) pending.delete(key);
      }
      mark('saved');
    })().finally(() => { running = null; });
    return running;
  };

  return {
    async read(key) {
      if (pending.has(key)) return pending.get(key)!;
      const database = await open();
      if (!database) return pending.get(key) ?? null;
      try {
        const value = await request(database.transaction(STORE, 'readonly').objectStore(STORE).get(key));
        return pending.get(key) ?? sanitisePersisted(value);
      } catch {
        return pending.get(key) ?? null;
      }
    },
    write(key, value) {
      pending.set(key, value);
      if (state !== 'failed') mark('saving');
      if (!timer && !running) timer = setTimeout(() => { void flush(); }, WRITE_DELAY_MS);
    },
    flush,
    close() {
      void flush().then(async () => { (await db)?.close(); }).catch(() => undefined);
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
export function indexedDbBackend(dbName = FILES_DB, storeName = FILES_STORE, strictWrites = false): KeyValueBackend | null {
  if (typeof indexedDB === 'undefined') return null;
  let db: Promise<IDBDatabase | null> | null = null;
  const open = (): Promise<IDBDatabase | null> => {
    if (db) return db;
    const opening = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(dbName, 1);
        let blocked = false;
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName); };
        req.onsuccess = () => {
          const database = req.result;
          if (blocked) { database.close(); return; }
          const release = () => { if (db === opening) db = null; };
          database.onversionchange = () => { database.close(); release(); };
          database.onclose = release;
          resolve(database);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => { blocked = true; resolve(null); };
      } catch { resolve(null); }
    });
    db = opening;
    void opening.then((result) => { if (!result && db === opening) db = null; });
    return opening;
  };
  const get = async (key: string): Promise<unknown> => {
    const database = await open();
    if (!database) return undefined;
    try { return await request(database.transaction(storeName, 'readonly').objectStore(storeName).get(key)); }
    catch { return undefined; }
  };
  const write = async (act: (store: IDBObjectStore) => IDBRequest): Promise<void> => {
    const handle = open();
    const database = await handle;
    if (!database) {
      if (strictWrites) throw new Error('Project storage unavailable');
      return;
    }
    try {
      const tx = strictWrites
        ? database.transaction(storeName, 'readwrite', { durability: 'strict' })
        : database.transaction(storeName, 'readwrite');
      const committed = new Promise<boolean>((resolve) => {
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
      });
      try { act(tx.objectStore(storeName)); }
      catch { tx.abort(); }
      if (!await committed) throw new Error('Storage transaction did not commit');
    } catch (error) {
      if (db === handle) { db = null; database.close(); }
      if (strictWrites) throw error;
    }
  };
  return {
    get,
    put: (key, value) => write((store) => store.put(value, key)),
    remove: (key) => write((store) => store.delete(key)),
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

interface ConfirmableLocationStore extends LocationStore {
  /** Store this record now and report whether it actually committed. A failed write stays queued for a later flush. */
  writeConfirmed(projectId: string, entry: V3ProjectFiles): Promise<boolean>;
}

export function openLocationStore(backend: KeyValueBackend | null = indexedDbBackend(FILES_DB, FILES_STORE, true)): ConfirmableLocationStore {
  const pending = new Map<string, V3ProjectFiles>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Serialize all writes and removals, including batches already taken out of pending.
  // A slow older save must never overwrite a newer list or recreate a removed project.
  let operations: Promise<void> = Promise.resolve();
  const enqueue = (operation: () => Promise<void>): Promise<void> => {
    operations = operations.then(operation, operation);
    return operations;
  };
  const savePending = async (id: string, entry: V3ProjectFiles): Promise<boolean> => {
    if (!backend || pending.get(id) !== entry) return false;
    try {
      await backend.put(id, entry);
      if (pending.get(id) === entry) pending.delete(id);
      return true;
    } catch {
      // Keep the newest location list in this session and retry on a later flush.
      return false;
    }
  };
  const keepPending = (id: string, entry: V3ProjectFiles) => {
    const kept = { files: [...entry.files], dropped: [...entry.dropped] };
    pending.set(id, kept);
    return kept;
  };
  const flush = (): Promise<void> => {
    if (timer) { clearTimeout(timer); timer = null; }
    const batch = [...pending.entries()];
    if (!backend) { pending.clear(); return operations; }
    if (!batch.length) return operations;
    return enqueue(async () => {
      for (const [id, entry] of batch) await savePending(id, entry);
    });
  };
  return {
    async read(projectId) {
      const queued = pending.get(projectId);
      if (queued) return { files: [...queued.files], dropped: [...queued.dropped] };
      // A flush may have removed the entry from pending without finishing the write.
      // Wait for the operations already requested before consulting stored locations.
      await operations;
      const latest = pending.get(projectId);
      if (latest) return { files: [...latest.files], dropped: [...latest.dropped] };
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
      keepPending(projectId, entry);
      if (!timer) timer = setTimeout(() => { void flush(); }, WRITE_DELAY_MS);
    },
    async writeConfirmed(projectId, entry) {
      if (!backend) return false;
      const kept = keepPending(projectId, entry);
      let committed = false;
      await enqueue(async () => { committed = await savePending(projectId, kept); });
      return committed;
    },
    flush,
    remove(projectId) {
      pending.delete(projectId);
      return enqueue(async () => {
        try { await backend?.remove(projectId); } catch { /* nothing to forget */ }
      });
    },
  };
}
