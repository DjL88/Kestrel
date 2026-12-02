/**
 * What measuring found for each file, kept between sessions (Worker D's import bench, 30 Nov 2026: after a reload the
 * same 2,000 files were measured again from scratch, 72 s). IndexedDB `inflight-v3-measures`, one entry per file, keyed
 * exactly like the decisions in persistence.ts (name + size + last-modified; the same key for a linked desktop file).
 * An entry holds the EXIF the measure read, the measures, the small grid tile (at most 512 px, the same JPEG the grid
 * shows), the measured picture's size and, for a photo with GPS, its place names (worked out once, src/core/placeName.ts).
 * Never the original or a full-size picture.
 *
 * Never attached to a different file: an entry is used only when
 *   - its key matches (name, size, last-modified), AND
 *   - its `fingerprint` matches a hash of the file's first FINGERPRINT_BYTES (read anyway to tell the format; it holds
 *     the EXIF capture time and the camera's own IDs, so two files that share a name, size and time still differ), AND
 *   - its `kind` is the kind the file was detected as now, AND
 *   - its `version` is MEASURE_VERSION: any change to how photos are measured bumps it and every entry is measured again
 *     (measureCache.test.ts fails when the measuring code changes without a bump).
 * A separate database, so the decisions are stored exactly as before. Every call fails soft: without storage the files
 * are simply measured again.
 */
import type { V3Exif, V3Kind, V3Measures, V3Place } from '../contract';
import { readPlaceName } from '../../core/placeName';

const DB_NAME = 'inflight-v3-measures';
const STORE = 'measures';
const WRITE_DELAY_MS = 500;

/**
 * Bump when anything that decides a measure, the EXIF read for it or the tile changes (measureWorker.ts and what it
 * imports). The test pins a hash of those files to this number.
 */
export const MEASURE_VERSION = 4;
/** How much of the file's start is hashed (and read for the format check). */
export const FINGERPRINT_BYTES = 16 * 1024;
/** The most entries kept; beyond it the oldest measured go first (about 40 KB each: about 800 MB at most). */
export const MAX_ENTRIES = 20_000;

export interface MeasureEntry {
  version: number;
  fingerprint: string;
  kind: V3Kind;
  exif: V3Exif;
  measures: V3Measures;
  /** The grid tile (JPEG), exactly as measured. */
  thumb: Blob;
  width: number;
  height: number;
  /** The developed original's size, when it was developed from its sensor data to be measured. */
  fullPixels?: { width: number; height: number } | null;
  /**
   * The place names for the file's GPS position (src/core/placeName.ts), once worked out. Absent: not worked out yet (or
   * no GPS); the engine works them out and writes the entry again.
   */
  place?: V3Place;
  /** When it was measured (ms): the oldest go first when trimming. */
  usedAt: number;
}

/** FNV-1a (64-bit, as two 32-bit halves) of the bytes and the file size: cheap, stable, not a security hash. */
export function fingerprintOf(head: Uint8Array, size: number): string {
  let a = 0x811c9dc5 ^ (size >>> 0);
  let b = 0x01000193 ^ Math.floor(size / 2 ** 32);
  for (let i = 0; i < head.length; i += 1) {
    a = Math.imul(a ^ head[i], 0x01000193) >>> 0;
    b = Math.imul(b ^ head[i] ^ (i & 0xff), 0x5bd1e995) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}:${head.length}`;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const KINDS: readonly V3Kind[] = ['raw', 'jpeg', 'heic', 'png', 'webp', 'avif'];

/** A stored entry read back: anything malformed is null (measured again), never trusted. */
export function sanitiseMeasureEntry(value: unknown): MeasureEntry | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const m = v.measures as Record<string, unknown> | null;
  if (!finite(v.version) || typeof v.fingerprint !== 'string' || !KINDS.includes(v.kind as V3Kind)) return null;
  if (!m || typeof m !== 'object' || !finite(m.score) || !finite(m.peakSharpness) || typeof m.dhash !== 'string' || !Array.isArray(m.meanLab)) return null;
  if (typeof Blob === 'undefined' || !(v.thumb instanceof Blob) || v.thumb.size === 0) return null;
  if (!finite(v.width) || !finite(v.height) || !v.exif || typeof v.exif !== 'object') return null;
  const full = v.fullPixels as Record<string, unknown> | null | undefined;
  const place = readPlaceName(v.place);
  return {
    ...(place ? { place } : {}),
    version: v.version, fingerprint: v.fingerprint, kind: v.kind as V3Kind, exif: v.exif as V3Exif, measures: m as unknown as V3Measures,
    thumb: v.thumb, width: v.width, height: v.height,
    fullPixels: full && finite(full.width) && finite(full.height) ? { width: full.width, height: full.height } : null,
    usedAt: finite(v.usedAt) ? v.usedAt : 0,
  };
}

/** True only when the entry is for this very file, measured the way photos are measured now. */
export function entryFits(entry: MeasureEntry | null, file: { fingerprint: string; kind: V3Kind }): entry is MeasureEntry {
  return !!entry && entry.version === MEASURE_VERSION && entry.fingerprint === file.fingerprint && entry.kind === file.kind;
}

export interface MeasureCache {
  read(key: string): Promise<MeasureEntry | null>;
  /** Queue a write (coalesced per key). */
  write(key: string, entry: MeasureEntry): void;
  flush(): Promise<void>;
  close(): void;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}

/** Keep only the newest entries. Walk one value at a time, retaining just keys and timestamps (not the thumbnails).
 *  Count, scan and delete in a single transaction so a concurrent refresh cannot be evicted using its old timestamp.
 */
export function trimMeasureCache(database: IDBDatabase, maxEntries = MAX_ENTRIES): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = database.transaction(STORE, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Measure cache trim aborted'));
    const store = tx.objectStore(STORE);
    const count = store.count();
    count.onsuccess = () => {
      const excess = count.result - maxEntries;
      if (excess <= 0) return;
      const order: { key: IDBValidKey; usedAt: number }[] = [];
      const scan = store.openCursor();
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (cursor) {
          const at = (cursor.value as { usedAt?: unknown } | null)?.usedAt;
          order.push({ key: cursor.primaryKey, usedAt: finite(at) ? at : 0 });
          cursor.continue();
          return;
        }
        order.sort((a, b) => a.usedAt - b.usedAt);
        for (const { key } of order.slice(0, excess)) store.delete(key);
      };
    };
  });
}

export function openMeasureCache(): MeasureCache {
  let db: Promise<IDBDatabase | null> | null = null;
  const pending = new Map<string, MeasureEntry>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writesSinceTrim = 0;

  const open = (): Promise<IDBDatabase | null> => {
    if (db) return db;
    db = new Promise<IDBDatabase | null>((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch { resolve(null); }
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
      for (const [key, value] of batch) tx.objectStore(STORE).put(value, key);
      await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve(); });
    } catch { /* storage refused (quota): measured again next time */ }
    writesSinceTrim += batch.length;
    if (writesSinceTrim >= 500) { writesSinceTrim = 0; void trimMeasureCache(database).catch(() => undefined); }
  };

  return {
    async read(key) {
      const queued = pending.get(key);
      if (queued) return queued;
      const database = await open();
      if (!database) return null;
      try {
        return sanitiseMeasureEntry(await request(database.transaction(STORE, 'readonly').objectStore(STORE).get(key)));
      } catch {
        return null;
      }
    },
    write(key, entry) {
      pending.set(key, entry);
      if (!timer) timer = setTimeout(() => { void flush(); }, WRITE_DELAY_MS);
    },
    flush,
    close() { void flush().then(() => open()).then((database) => database?.close()).catch(() => undefined); },
  };
}
