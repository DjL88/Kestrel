/**
 * The pipeline's per-photo cache in IndexedDB `inflight-v3-pipeline`: small answers only (labels, fused subject box,
 * species, coarse mask), keyed by the file key + step + the model that made it, so a different model never reuses an
 * old answer. Never pixels of the photo beyond a coarse mask grid, never the develop. Fails soft like persistence.ts:
 * without storage the pipeline simply runs again next time.
 */
import type { PipelineCache } from './pipeline';

const DB_NAME = 'inflight-v3-pipeline';
const STORE = 'results';
/** The most answers kept in memory as well, so a photo revisited this session needs no database read. */
const MEMORY_LIMIT = 4000;

export function openPipelineCache(): PipelineCache & { close(): void } {
  let db: Promise<IDBDatabase | null> | null = null;
  const memory = new Map<string, unknown>();

  const remember = (key: string, value: unknown) => {
    memory.delete(key);
    memory.set(key, value);
    if (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value as string);
  };

  const open = (): Promise<IDBDatabase | null> => {
    db ??= new Promise<IDBDatabase | null>((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return db;
  };

  return {
    async get(key) {
      if (memory.has(key)) return memory.get(key);
      const database = await open();
      if (!database) return undefined;
      try {
        const value = await new Promise<unknown>((resolve, reject) => {
          const req = database.transaction(STORE, 'readonly').objectStore(STORE).get(key);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        if (value !== undefined) remember(key, value);
        return value;
      } catch {
        return undefined;
      }
    },
    put(key, value) {
      remember(key, value);
      void open().then((database) => {
        if (!database) return;
        try { database.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key); } catch { /* quota or closed: memory only */ }
      });
    },
    close() {
      void db?.then((database) => database?.close()).catch(() => undefined);
    },
  };
}
