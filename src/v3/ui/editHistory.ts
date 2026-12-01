/**
 * The edit history on this device (owner, 30 Nov 2026: "a record of original vs final … logging the camera make and
 * model"): one `EditRecord` (src/core/editLearning.ts) per photo whose edit started from Auto, in IndexedDB
 * `inflight-v3-edit-history` beside the recipes. Numbers and fixed words only. Each entry is keyed by a short hash of
 * the photo's identity on this device (never sent, never exported) and carries a random `ref` so a shared copy can be
 * replaced by a newer one. Every call fails soft: without storage the history lives for this window only.
 *
 * Two switches, kept in this browser (localStorage `inflight.v3.learning`):
 *   - learnFromEdits (on by default): tune Auto to this person's own consistent corrections, on this device;
 *   - shareEdits (off by default): send these records to InFlight to improve Auto for everyone (needs sign-in and the
 *     account's consent, editLearningShare.ts).
 */
import { useSyncExternalStore } from 'react';
import { sanitiseEditRecord, type EditRecord } from '../../core/editLearning';

const DB_NAME = 'inflight-v3-edit-history';
const STORE = 'records';
const SWITCHES_KEY = 'inflight.v3.learning';
/** Kept at most: the oldest go first (the bias only reads the latest 200 per camera anyway). */
export const HISTORY_LIMIT = 5000;

export interface HistoryEntry { key: string; ref: string; record: EditRecord }

export interface LearningSwitches { learnFromEdits: boolean; shareEdits: boolean }
const DEFAULT_SWITCHES: LearningSwitches = { learnFromEdits: true, shareEdits: false };

/** FNV-1a, 64-bit as two halves: a stable short key for the photo's identity, so the store never holds a file name. */
export function historyKey(identity: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < identity.length; i += 1) {
    const c = identity.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export function randomRef(): string {
  const bytes = new Uint8Array(8);
  try { crypto.getRandomValues(bytes); } catch { for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256); }
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ in memory, mirrored to IndexedDB

let entries = new Map<string, HistoryEntry>();
let loaded: Promise<void> | null = null;
let ready = false;
/** True once the stored history has been read (or there is none to read). */
export const historyReady = () => ready;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version += 1; for (const listener of listeners) listener(); };

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
let db: Promise<IDBDatabase | null> | null = null;
const database = () => (db ??= openDb());

async function run(mode: IDBTransactionMode, work: (store: IDBObjectStore) => void): Promise<void> {
  const d = await database();
  if (!d) return;
  try {
    const tx = d.transaction(STORE, mode);
    work(tx.objectStore(STORE));
    await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve(); });
  } catch { /* storage refused: this window keeps it */ }
}

function sanitiseEntry(raw: unknown): HistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.key !== 'string' || !/^[0-9a-f]{16}$/.test(value.key)) return null;
  if (typeof value.ref !== 'string' || !/^[0-9a-f]{16}$/.test(value.ref)) return null;
  const record = sanitiseEditRecord(value.record);
  return record ? { key: value.key, ref: value.ref, record } : null;
}

/** Read the history once (later calls share the first read). */
export function loadHistory(): Promise<void> {
  if (loaded) return loaded;
  loaded = (async () => {
    const d = await database();
    if (!d) { ready = true; return; }
    try {
      const all = await new Promise<unknown[]>((resolve) => {
        const req = d.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        req.onsuccess = () => resolve(req.result as unknown[]);
        req.onerror = () => resolve([]);
      });
      const read = all.map(sanitiseEntry).filter((e): e is HistoryEntry => e !== null);
      // Anything written in this window before the read finished wins.
      entries = new Map([...read.map((e) => [e.key, e] as const), ...entries]);
    } catch { /* nothing kept */ }
    ready = true;
    changed();
  })();
  return loaded;
}

export const historyEntry = (key: string) => entries.get(key) ?? null;
/** Records oldest first (the bias reads the newest at the end). */
export const historyRecords = (exceptKey?: string): EditRecord[] => [...entries.values()].filter((e) => e.key !== exceptKey).map((e) => e.record);
export const historySize = () => entries.size;
/** Every device key (to queue the whole history when sharing is turned on). */
export const historyKeys = () => [...entries.keys()];

/** Keep (or replace) one photo's record. Returns the entry kept. */
export function putRecord(key: string, record: EditRecord): HistoryEntry {
  const previous = entries.get(key);
  const entry: HistoryEntry = { key, ref: previous?.ref ?? randomRef(), record };
  entries.delete(key);
  entries.set(key, entry);
  const drop: string[] = [];
  while (entries.size > HISTORY_LIMIT) { const oldest = entries.keys().next().value as string; entries.delete(oldest); drop.push(oldest); }
  void run('readwrite', (store) => { store.put(entry, key); for (const k of drop) store.delete(k); });
  changed();
  return entry;
}

/** "Delete my edit history": everything on this device, at once. */
export async function clearHistory(): Promise<void> {
  entries = new Map();
  changed();
  await run('readwrite', (store) => store.clear());
}

/** The history as a JSON file's text: the records only (no device keys). */
export function exportHistoryJson(appVersion: string): string {
  return JSON.stringify({
    kind: 'inflight-edit-history', version: 1, appVersion,
    records: [...entries.values()].map((e) => e.record),
  }, null, 1);
}

// ------------------------------------------------------------------ the two switches

const local = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function sanitiseSwitches(raw: unknown): LearningSwitches {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    learnFromEdits: typeof value.learnFromEdits === 'boolean' ? value.learnFromEdits : DEFAULT_SWITCHES.learnFromEdits,
    shareEdits: typeof value.shareEdits === 'boolean' ? value.shareEdits : DEFAULT_SWITCHES.shareEdits,
  };
}

let switches: LearningSwitches | null = null;
export function learningSwitches(): LearningSwitches {
  if (!switches) {
    try { const raw = local()?.getItem(SWITCHES_KEY); switches = sanitiseSwitches(raw ? JSON.parse(raw) : null); } catch { switches = DEFAULT_SWITCHES; }
  }
  return switches;
}
export function setLearningSwitches(change: Partial<LearningSwitches>): void {
  switches = sanitiseSwitches({ ...learningSwitches(), ...change });
  try { local()?.setItem(SWITCHES_KEY, JSON.stringify(switches)); } catch { /* this window only */ }
  changed();
}

function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export const subscribeHistory = subscribe;

/** Re-renders when the history or the switches change. */
export function useEditHistory(): { size: number; switches: LearningSwitches; version: number } {
  const v = useSyncExternalStore(subscribe, () => version, () => 0);
  return { size: entries.size, switches: learningSwitches(), version: v };
}

/** For tests: forget the in-memory state. */
export function resetHistoryForTests(): void { entries = new Map(); loaded = null; ready = false; switches = null; version = 0; }
