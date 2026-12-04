/**
 * The .cube LUTs the person imported, kept on this device only (IndexedDB), so a recipe's LUT reference still renders
 * after a restart and offline. Nothing is uploaded. When storage is unavailable (a private window), a LUT works for this
 * session only. Every table read back is checked again before it is used.
 */
import { lutById, registerLut, type CubeLut } from '../core/cubeLut';

const DB = 'kestrel-luts';
const STORE = 'luts';
/** At most this many LUTs are kept (a 65-point LUT is about 3 MB). */
export const MAX_STORED_LUTS = 24;

const listeners = new Set<() => void>();
export const onLutsChange = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const changed = () => { for (const l of listeners) l(); };

let order: string[] = [];

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}

const valid = (v: unknown): v is CubeLut => {
  if (typeof v !== 'object' || v === null) return false;
  const l = v as CubeLut;
  return typeof l.id === 'string' && typeof l.name === 'string' && (l.kind === '1d' || l.kind === '3d') && Number.isInteger(l.size)
    && l.table instanceof Float32Array && l.table.length === (l.kind === '3d' ? l.size ** 3 : l.size) * 3
    && Array.isArray(l.domainMin) && Array.isArray(l.domainMax);
};

let loading: Promise<void> | null = null;
/** Read every kept LUT into this thread once; later calls share the first read. Never rejects. */
export function loadStoredLuts(): Promise<void> {
  loading ??= (async () => {
    const db = await open();
    if (!db) return;
    const all = await new Promise<unknown[]>((resolve) => {
      try {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        req.onsuccess = () => resolve(req.result as unknown[]);
        req.onerror = () => resolve([]);
      } catch { resolve([]); }
    });
    db.close();
    for (const lut of all) if (valid(lut)) { registerLut(lut); if (!order.includes(lut.id)) order.push(lut.id); }
    changed();
  })();
  return loading;
}

/** The LUTs available on this device, in the order they were imported. */
export function storedLuts(): CubeLut[] {
  return order.map((id) => lutById(id)).filter((l): l is CubeLut => Boolean(l));
}

async function write(action: (store: IDBObjectStore) => void): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      action(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
      tx.onabort = () => { db.close(); resolve(false); };
    } catch { db.close(); resolve(false); }
  });
}

/** Keep a parsed LUT. Returns 'kept', 'session' (storage unavailable: this session only) or 'full'. */
export async function keepLut(lut: CubeLut): Promise<'kept' | 'session' | 'full'> {
  await loadStoredLuts();
  if (!order.includes(lut.id) && order.length >= MAX_STORED_LUTS) return 'full';
  registerLut(lut);
  if (!order.includes(lut.id)) order.push(lut.id);
  changed();
  return (await write((s) => { s.put(lut); })) ? 'kept' : 'session';
}

/**
 * Remove a LUT from this device's list and storage. It stays usable until the app restarts (so open photos do not change
 * under the person); after that, photos that refer to it keep the reference and say the LUT is missing.
 */
export async function removeLut(id: string): Promise<void> {
  order = order.filter((x) => x !== id);
  changed();
  await write((s) => { s.delete(id); });
}
