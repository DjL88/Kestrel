/**
 * Share (P7): the place's own state, kept while the person moves between places in this window.
 * - the Share document (shapes, framing, finishes per photo) with its Undo history: every change is ONE Undo step,
 *   even "All N photos" (core/shareDoc.ts);
 * - the person's Share preferences in this browser only (file type, "Also save a copy with the overlay", which is on
 *   by default, saved overlay presets, Files or ZIP, and "At each platform's size", off by default). Storage that
 *   fails (a private window) just means the defaults;
 * - each photo's set-up kept between sessions (shareKeep.ts, `useKeptShares`), and the last Formats save so it can be
 *   made again ("Save again", V2's Export again).
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { OVERLAY_FONTS, readRowsBlock, type OverlayFontId, type OverlayPreset } from '../../../core/overlayRows';
import { commit, newShareDoc, redo, seedPhotos, startHistory, undo, type PhotoShare, type ShareDoc, type ShareHistory } from '../../../core/shareDoc';
import type { V3ExportFormat, V3Photo } from '../../contract';
import { indexedDbBackend } from '../../engine/persistence';
import { restoredPhotoKey } from '../../engine/projectBackup';
import { resetShareView } from './shareView';
import { SHARE_DB, SHARE_STORE, openShareKeep, shareKey, type ShareKeep } from '../shareKeep';

let history: ShareHistory = startHistory(newShareDoc());
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

export function useShareHistory() {
  const h = useSyncExternalStore(subscribe, () => history, () => history);
  const change = useCallback((next: (doc: ShareDoc) => ShareDoc) => { const was = history; history = commit(history, next(history.present)); if (history !== was) changed(); }, []);
  const back = useCallback(() => { const was = history; history = undo(history); if (history !== was) changed(); return history !== was; }, []);
  const forward = useCallback(() => { const was = history; history = redo(history); if (history !== was) changed(); return history !== was; }, []);
  return { doc: h.present, canUndo: h.past.length > 0, canRedo: h.future.length > 0, change, undo: back, redo: forward };
}

/**
 * Bring kept set-ups (by photo id) in WITHOUT an Undo step: they are what the photo already had, so every step of the
 * history gets them (Undo never takes a kept finish away).
 */
export function seedShares(kept: Readonly<Record<string, PhotoShare>>) {
  const present = seedPhotos(history.present, kept);
  if (present === history.present) return;
  history = { past: history.past.map((d) => seedPhotos(d, kept)), present, future: history.future.map((d) => seedPhotos(d, kept)) };
  changed();
}

let keepStore: ShareKeep | null = null;
function keepOf(): ShareKeep {
  if (keepStore) return keepStore;
  const store = openShareKeep(indexedDbBackend(SHARE_DB, SHARE_STORE));
  keepStore = store;
  // A change made just before the window is closed or hidden is written then, not lost with the short write delay.
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => { void store.flush(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void store.flush(); });
  }
  return store;
}
/** Photo ids already looked up in the kept store this window. */
const looked = new Set<string>();

/**
 * Keep each photo's Share set-up between sessions: kept set-ups come back for these photos (once per photo per
 * window), and every change is kept shortly after it is made. A photo already changed in this window keeps its change.
 */
export function useKeptShares(photos: readonly V3Photo[], doc: ShareDoc) {
  const keys = useMemo(() => new Map(photos.map((p) => [p.id, p.backupProjectId ? restoredPhotoKey(p.backupProjectId, shareKey(p)) : shareKey(p)])), [photos]);
  useEffect(() => {
    const ask = [...keys].filter(([id]) => !looked.has(id));
    if (!ask.length) return;
    for (const [id] of ask) looked.add(id);
    void keepOf().load(ask.map(([, key]) => key)).then((found) => {
      if (!found.size) return;
      const byId: Record<string, PhotoShare> = {};
      for (const [id, key] of ask) { const share = found.get(key); if (share) byId[id] = share; }
      seedShares(byId);
    });
  }, [keys]);
  useEffect(() => {
    const entries = Object.entries(doc.photos).flatMap(([id, share]) => { const key = keys.get(id); return key ? [[key, share] as const] : []; });
    if (entries.length) keepOf().keep(entries);
  }, [doc, keys]);
}

/** The photos of the last Formats save in this window, for "Save again" (V2's Export again). */
let lastSaveIds: string[] | null = null;
const lastListeners = new Set<() => void>();
export function rememberSave(ids: readonly string[]) { lastSaveIds = [...ids]; for (const l of lastListeners) l(); }
export function useLastSave(): string[] | null {
  return useSyncExternalStore((l) => { lastListeners.add(l); return () => lastListeners.delete(l); }, () => lastSaveIds, () => null);
}

/** For tests and Start again: a fresh document. */
export function resetShare() { history = startHistory(newShareDoc()); looked.clear(); lastSaveIds = null; resetShareView(); changed(); }

/**
 * The watermark library (V2's WatermarkLibrary): the person's own logos (PNG or SVG) and signatures, kept in this
 * browser only and never uploaded. The InFlight kite is always there and is not stored.
 */
export interface LibraryMark {
  id: string;
  kind: 'image' | 'signature';
  name: string;
  imageData?: string;
  text?: string;
  font?: OverlayFontId;
}
export const MAX_LIBRARY = 12;
/** A logo larger than this (as a data URL) is refused: the library lives in this browser's small storage. */
export const MAX_LOGO_BYTES = 1_500_000;

export function cleanLibrary(value: unknown): LibraryMark[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((raw): LibraryMark[] => {
    if (!raw || typeof raw !== 'object') return [];
    const m = raw as Partial<LibraryMark>;
    if (typeof m.id !== 'string' || !m.id || seen.has(m.id)) return [];
    seen.add(m.id);
    const name = typeof m.name === 'string' ? m.name.slice(0, 60) : '';
    if (m.kind === 'image' && typeof m.imageData === 'string' && /^data:image\/(png|svg\+xml);/.test(m.imageData) && m.imageData.length <= MAX_LOGO_BYTES) {
      return [{ id: m.id, kind: 'image', name, imageData: m.imageData }];
    }
    if (m.kind === 'signature' && typeof m.text === 'string' && m.text.trim()) {
      return [{ id: m.id, kind: 'signature', name: name || m.text.slice(0, 60), text: m.text.slice(0, 80), ...(OVERLAY_FONTS.includes(m.font as OverlayFontId) ? { font: m.font } : {}) }];
    }
    return [];
  }).slice(0, MAX_LIBRARY);
}

export interface SharePrefs {
  file: V3ExportFormat;
  quality: number;
  overlayCopy: boolean;
  /**
   * "Include camera details" in saved JPEGs, per project (key: project id, '' with no project): off unless the person
   * turned it on for that project (P0.6). Read with `cameraDetailsFor`, changed with `cameraDetailsPatch`.
   */
  cameraDetails: Record<string, boolean>;
  presets: OverlayPreset[];
  marks: LibraryMark[];
  /** "Save as": each file on its own, or one ZIP (V2's Save as ZIP). */
  into: 'files' | 'zip';
  /** Social formats at each platform's size (smaller files for posting); off = full size, as always. */
  platformSize: boolean;
  /** X7: also save a readable edit receipt (recipe, "no generated pixels") beside each photo. Off by default. */
  editReceipt: boolean;
  /** Snap text and watermark while dragging (on by default; Alt places freely either way). */
  snap: boolean;
}

const KEY = 'inflight.v3.share';
/** Projects whose camera-details choice is kept (the most recent ones; others fall back to off). */
const MAX_PROJECT_CHOICES = 200;

function cleanCameraDetails(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const kept = Object.entries(value as Record<string, unknown>).filter(([id, on]) => on === true && id.length <= 100);
  return Object.fromEntries(kept.slice(-MAX_PROJECT_CHOICES).map(([id]) => [id, true]));
}

/** Whether saved JPEGs of project `projectId` include camera details: only when turned on for that project. */
export function cameraDetailsFor(prefs: SharePrefs, projectId: string | null | undefined): boolean {
  return prefs.cameraDetails[projectId ?? ''] === true;
}

/** The prefs patch that turns camera details on or off for project `projectId` only. */
export function cameraDetailsPatch(prefs: SharePrefs, projectId: string | null | undefined, on: boolean): Partial<SharePrefs> {
  const next = { ...prefs.cameraDetails };
  delete next[projectId ?? ''];
  if (on) next[projectId ?? ''] = true;
  return { cameraDetails: cleanCameraDetails(next) };
}
const DEFAULT_PREFS: SharePrefs = { file: 'jpeg', quality: 92, overlayCopy: true, cameraDetails: {}, presets: [], marks: [], into: 'files', platformSize: false, editReceipt: false, snap: true };

function readPrefs(): SharePrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SharePrefs> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_PREFS;
    return {
      file: raw.file === 'tiff16' ? 'tiff16' : 'jpeg',
      quality: Number.isFinite(raw.quality) ? Math.min(100, Math.max(50, Math.round(raw.quality!))) : 92,
      overlayCopy: raw.overlayCopy !== false,
      cameraDetails: cleanCameraDetails(raw.cameraDetails),
      presets: Array.isArray(raw.presets)
        ? raw.presets.slice(0, 30).filter((p) => p && typeof p.name === 'string').map((p) => ({ id: String(p.id), name: String(p.name).slice(0, 60), block: readRowsBlock(p.block) }))
        : [],
      marks: cleanLibrary(raw.marks),
      into: raw.into === 'zip' ? 'zip' : 'files',
      platformSize: raw.platformSize === true,
      editReceipt: raw.editReceipt === true,
      snap: raw.snap !== false,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

let prefs: SharePrefs | null = null;
const prefListeners = new Set<() => void>();

export function useSharePrefs(): [SharePrefs, (patch: Partial<SharePrefs>) => void] {
  const value = useSyncExternalStore(
    (listener) => { prefListeners.add(listener); return () => prefListeners.delete(listener); },
    () => (prefs ??= readPrefs()),
    () => DEFAULT_PREFS,
  );
  const set = useCallback((patch: Partial<SharePrefs>) => {
    prefs = { ...(prefs ?? readPrefs()), ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* kept for this window only */ }
    for (const listener of prefListeners) listener();
  }, []);
  return [value, set];
}
