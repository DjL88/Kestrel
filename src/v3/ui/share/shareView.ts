/**
 * Share's position kept while the person moves between places (owner, 4 Dec 2026: "going between tabs should hold
 * your position for the selected photo … setting a video area, going to another page then coming back, currently
 * resets the video area"). Share unmounts when you go to Choose or Edit, so its own `useState` used to start again.
 *
 * - `useShareView`: the screen's position (which tab, which finish section, Carousel, Collage, This photo or All),
 *   held in this window like `useState`, but outliving the screen;
 * - `useVideoFor`: each photo's Video settings (style, shape, length, start and end boxes …), kept per photo in this
 *   browser (the same file key as the Share finish, `shareKeep.shareKey`) so they come back on return and after a
 *   reopen. Storage that fails (a private window) means this window only. "Reset to defaults" forgets them.
 *
 * Pure helpers (`cleanVideoSettings`, `keepVideo`) are unit-tested in ../shareView.test.ts.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { DEFAULT_VIDEO, VIDEO_CHOICES, VIDEO_SHAPES, changeVideo, type Box, type VideoSettings } from '../videoPlan';

// ---- Pure -----------------------------------------------------------------------------------------------------------

/** Photos whose Video settings are kept (the most recently changed; older ones fall back to the defaults). */
export const MAX_KEPT_VIDEOS = 300;

function cleanBox(value: unknown): Box | null {
  if (!value || typeof value !== 'object') return null;
  const b = value as Partial<Box>;
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
  if (!ok(b.x) || !ok(b.y) || !ok(b.w) || !ok(b.h) || b.w <= 0 || b.h <= 0 || b.x + b.w > 1.0001 || b.y + b.h > 1.0001) return null;
  return { x: b.x, y: b.y, w: b.w, h: b.h };
}

/** Settings read back from storage, checked field by field; anything unknown is the default. */
export function cleanVideoSettings(value: unknown): VideoSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Partial<Record<keyof VideoSettings, unknown>>;
  const style = VIDEO_CHOICES.includes(v.style as VideoSettings['style']) ? (v.style as VideoSettings['style']) : DEFAULT_VIDEO.style;
  const shape = VIDEO_SHAPES.includes(v.shape as VideoSettings['shape']) ? (v.shape as VideoSettings['shape']) : DEFAULT_VIDEO.shape;
  const base: VideoSettings = {
    style,
    blend: v.blend === 'crossfade' ? 'crossfade' : 'wipe',
    shape,
    seconds: typeof v.seconds === 'number' ? v.seconds : DEFAULT_VIDEO.seconds,
    easing: v.easing === 'lively' ? 'lively' : 'calm',
    overlayEnd: v.overlayEnd !== false,
    onFormats: v.onFormats === true,
    start: cleanBox(v.start),
    end: cleanBox(v.end),
    ...(v.mark === true ? { mark: true } : {}),
  };
  // Seconds clamped to 6–15 whole, as every change is.
  return changeVideo(base, {});
}

/** Keep (or, with null, forget) one photo's settings; the newest last, at most MAX_KEPT_VIDEOS. */
export function keepVideo(kept: Readonly<Record<string, VideoSettings>>, key: string, settings: VideoSettings | null): Record<string, VideoSettings> {
  const next = { ...kept };
  delete next[key];
  if (settings) next[key] = settings;
  const keys = Object.keys(next);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_KEPT_VIDEOS))) delete next[old];
  return next;
}

export function readKeptVideos(raw: string | null): Record<string, VideoSettings> {
  try {
    const parsed = JSON.parse(raw ?? 'null') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    let out: Record<string, VideoSettings> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const clean = key.length <= 400 ? cleanVideoSettings(value) : null;
      if (clean) out = keepVideo(out, key, clean);
    }
    return out;
  } catch {
    return {};
  }
}

// ---- The screen's position, held in this window ---------------------------------------------------------------------

const view = new Map<string, unknown>();
const viewListeners = new Set<() => void>();
const viewSubscribe = (l: () => void) => { viewListeners.add(l); return () => viewListeners.delete(l); };

/** Like useState, but the value outlives Share's screen (kept for this window, never stored). */
export function useShareView<T>(key: string, initial: T): [T, (next: T | ((was: T) => T)) => void] {
  const value = useSyncExternalStore(viewSubscribe, () => (view.has(key) ? (view.get(key) as T) : initial), () => initial);
  const set = useCallback((next: T | ((was: T) => T)) => {
    const was = (view.has(key) ? view.get(key) : initial) as T;
    const value = typeof next === 'function' ? (next as (was: T) => T)(was) : next;
    if (Object.is(value, was)) return;
    view.set(key, value);
    for (const l of viewListeners) l();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, set];
}

/**
 * The same window-long memory read and written without a hook, for view-only positions that change often (Choose's
 * scroll, Edit's zoom): nothing re-renders on a write. Edit and Choose keep their positions here too (owner, 5 Dec 2026:
 * going between Choose, Edit and Share holds your position for the selected photo).
 */
export function peekView<T>(key: string): T | undefined { return view.get(key) as T | undefined; }
export function pokeView<T>(key: string, value: T | undefined) { if (value === undefined) view.delete(key); else view.set(key, value); }

// ---- Each photo's Video settings, kept in this browser ---------------------------------------------------------------

const VIDEO_KEY = 'inflight.v3.share.video';
let videos: Record<string, VideoSettings> | null = null;
const videoListeners = new Set<() => void>();
const keptVideos = () => {
  if (videos) return videos;
  let raw: string | null = null;
  try { raw = localStorage.getItem(VIDEO_KEY); } catch { /* this window only */ }
  return (videos = readKeptVideos(raw));
};

/** One photo's Video settings (`key`: its file key, or null with no photo), with set and Reset to defaults. */
export function useVideoFor(key: string | null): [VideoSettings, (next: VideoSettings | ((was: VideoSettings) => VideoSettings)) => void, () => void] {
  const value = useSyncExternalStore(
    (l) => { videoListeners.add(l); return () => videoListeners.delete(l); },
    () => (key ? keptVideos()[key] ?? DEFAULT_VIDEO : DEFAULT_VIDEO),
    () => DEFAULT_VIDEO,
  );
  const write = useCallback((settings: VideoSettings | null) => {
    if (!key) return;
    videos = keepVideo(keptVideos(), key, settings);
    try { localStorage.setItem(VIDEO_KEY, JSON.stringify(videos)); } catch { /* kept for this window only */ }
    for (const l of videoListeners) l();
  }, [key]);
  const set = useCallback((next: VideoSettings | ((was: VideoSettings) => VideoSettings)) => {
    const was = key ? keptVideos()[key] ?? DEFAULT_VIDEO : DEFAULT_VIDEO;
    write(typeof next === 'function' ? next(was) : next);
  }, [key, write]);
  const reset = useCallback(() => write(null), [write]);
  return [value, set, reset];
}

/** For tests and Start again: Share opens as new. Kept Video settings stay with their photos. */
export function resetShareView() { view.clear(); for (const l of viewListeners) l(); }
