/**
 * The project store: decisions, stars, recipe history and format framing per photo, in this browser's IndexedDB.
 * Keyed by file name, size and date, so adding the same files again picks up where you left off. Originals are never
 * stored or changed; only these small records are.
 */
import type { Step } from './types';
import type { FormatId } from './formats';

export interface Saved {
  decision: 'keep' | 'skip' | null;
  stars: number;
  history: Step[];
  position: number;
  framing?: Partial<Record<FormatId, { x: number; y: number }>>;
  /** The formats chosen for this photo on Export. */
  formats?: FormatId[];
  /** When this record was last saved (ms since 1970). */
  touched?: number;
}

/** What earlier sessions left in this browser, for the Add screen. Names only; no pictures are kept. */
export interface EarlierWork { photos: number; kept: number; edited: number; names: string[]; touched: number | null }

export const photoKey = (file: File) => `${file.name}|${file.size}|${file.lastModified}`;

export function openStore() {
  let db: Promise<IDBDatabase | null> | null = null;
  const open = () => {
    db ??= new Promise((resolve) => {
      try {
        const request = indexedDB.open('inflight-v4', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('photos');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
    return db;
  };
  return {
    async summary(): Promise<EarlierWork> {
      const empty: EarlierWork = { photos: 0, kept: 0, edited: 0, names: [], touched: null };
      const d = await open();
      if (!d) return empty;
      return new Promise((resolve) => {
        const out = { ...empty, names: [] as string[] };
        const request = d.transaction('photos').objectStore('photos').openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { resolve(out); return; }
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
    async forgetAll(): Promise<void> {
      const d = await open();
      if (!d) return;
      await new Promise<void>((resolve) => {
        const tx = d.transaction('photos', 'readwrite');
        tx.objectStore('photos').clear();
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
