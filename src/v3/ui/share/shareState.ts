/**
 * Share (P7): the place's own state, kept while the person moves between places in this window.
 * - the Share document (shapes, framing, finishes per photo) with its Undo history: every change is ONE Undo step,
 *   even "All N photos" (core/shareDoc.ts);
 * - the person's Share preferences in this browser only (file type, "Also save a copy with the overlay", which is on
 *   by default, and saved overlay presets). Storage that fails (a private window) just means the defaults.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { readRowsBlock, type OverlayPreset } from '../../../core/overlayRows';
import { commit, newShareDoc, redo, startHistory, undo, type ShareDoc, type ShareHistory } from '../../../core/shareDoc';
import type { V3ExportFormat } from '../../contract';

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

/** For tests and Start again: a fresh document. */
export function resetShare() { history = startHistory(newShareDoc()); changed(); }

export interface SharePrefs {
  file: V3ExportFormat;
  quality: number;
  overlayCopy: boolean;
  presets: OverlayPreset[];
}

const KEY = 'inflight.v3.share';
const DEFAULT_PREFS: SharePrefs = { file: 'jpeg', quality: 92, overlayCopy: true, presets: [] };

function readPrefs(): SharePrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SharePrefs> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_PREFS;
    return {
      file: raw.file === 'tiff16' ? 'tiff16' : 'jpeg',
      quality: Number.isFinite(raw.quality) ? Math.min(100, Math.max(50, Math.round(raw.quality!))) : 92,
      overlayCopy: raw.overlayCopy !== false,
      presets: Array.isArray(raw.presets)
        ? raw.presets.slice(0, 30).filter((p) => p && typeof p.name === 'string').map((p) => ({ id: String(p.id), name: String(p.name).slice(0, 60), block: readRowsBlock(p.block) }))
        : [],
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
