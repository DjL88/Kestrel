/**
 * The project store: decisions, stars, recipe history and format framing per photo, in this browser's IndexedDB.
 * Keyed by file name, size and date, so adding the same files again picks up where you left off. Originals are never
 * stored or changed; only these small records are.
 */
import type { Step } from './types';
import type { FormatId, Framing } from './formats';

export interface Saved {
  decision: 'keep' | 'skip' | null;
  stars: number;
  history: Step[];
  position: number;
  framing?: Partial<Record<FormatId, Framing>>;
  /** The formats chosen for this photo on Export. */
  formats?: FormatId[];
  /** The photo's title for the details on exports. */
  title?: string;
  /** When this record was last saved (ms since 1970). */
  touched?: number;
}

/** What earlier sessions left in this browser, for the Add screen. Names only; no pictures are kept. */
export interface EarlierWork { photos: number; kept: number; edited: number; names: string[]; touched: number | null; reopenable: number }

export const photoKey = (file: File) => `${file.name}|${file.size}|${file.lastModified}`;

export function openStore() {
  let db: Promise<IDBDatabase | null> | null = null;
  const open = () => {
    db ??= new Promise((resolve) => {
      try {
        const request = indexedDB.open('inflight-v4', 2);
        request.onupgradeneeded = () => {
          const d = request.result;
          if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos');
          // File handles (Chrome and Edge on a computer): let earlier work reopen the same files, with permission.
          if (!d.objectStoreNames.contains('handles')) d.createObjectStore('handles');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
    return db;
  };
  return {
    async summary(): Promise<EarlierWork> {
      const empty: EarlierWork = { photos: 0, kept: 0, edited: 0, names: [], touched: null, reopenable: 0 };
      const d = await open();
      if (!d) return empty;
      return new Promise((resolve) => {
        const out = { ...empty, names: [] as string[] };
        const request = d.transaction('photos').objectStore('photos').openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            const count = d.transaction('handles').objectStore('handles').count();
            count.onsuccess = () => resolve({ ...out, reopenable: count.result });
            count.onerror = () => resolve(out);
            return;
          }
          const v = cursor.value as Saved;
          out.photos += 1;
          if (v.decision === 'keep') out.kept += 1;
          if (v.position > 1) out.edited += 1;
          if (out.names.length < 5) out.names.push(String(cursor.key).split('|')[0]);
          if (v.touched && (out.touched === null || v.touched > out.touched)) out.touched = v.touched;
          cursor.continue();
        };
        request.onerror = () => resolve(empty);
      });
    },
    async putHandles(entries: readonly [string, FileSystemFileHandle][]): Promise<void> {
      const d = await open();
      if (!d || entries.length === 0) return;
      await new Promise<void>((resolve) => {
        const tx = d.transaction('handles', 'readwrite');
        for (const [key, handle] of entries) tx.objectStore('handles').put(handle, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    },
    async handles(): Promise<FileSystemFileHandle[]> {
      const d = await open();
      if (!d) return [];
      return new Promise((resolve) => {
        const request = d.transaction('handles').objectStore('handles').getAll();
        request.onsuccess = () => resolve((request.result as FileSystemFileHandle[]) ?? []);
        request.onerror = () => resolve([]);
      });
    },
    async forgetAll(): Promise<void> {
      const d = await open();
      if (!d) return;
      await new Promise<void>((resolve) => {
        const tx = d.transaction(['photos', 'handles'], 'readwrite');
        tx.objectStore('photos').clear();
        tx.objectStore('handles').clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    },
    async get(key: string): Promise<Saved | null> {
      const d = await open();
      if (!d) return null;
      return new Promise((resolve) => {
        const request = d.transaction('photos').objectStore('photos').get(key);
        request.onsuccess = () => resolve((request.result as Saved | undefined) ?? null);
        request.onerror = () => resolve(null);
      });
    },
    async put(key: string, value: Saved): Promise<void> {
      const d = await open();
      if (!d) return;
      await new Promise<void>((resolve) => {
        const tx = d.transaction('photos', 'readwrite');
        tx.objectStore('photos').put({ ...value, touched: Date.now() }, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    },
  };
}
