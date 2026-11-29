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
}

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
        tx.objectStore('photos').put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    },
  };
}
