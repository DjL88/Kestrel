/**
 * The Edit canvas as pure maths (owner decision, wireframe comments 30 Nov: "the Edit photo area IS the V2 canvas").
 *
 * - The picture is fitted into its frame but never enlarged past its own pixels to fit (a small picture shows at 100%).
 * - Zoom is held as `scale`, a multiple of the fitted size (1 = fit), and said to the person as the true percentage of
 *   the original's pixels ("63%", "100%", "200%").
 * - Fit, 100% and 200% are one press each; + and − walk the true-percentage stops; the canvas goes up to 400%.
 * - Past what the review picture holds, the canvas asks the engine for exact 100% tiles of the full develop (`tileRects`),
 *   so a zoomed photo shows real detail, never an enlarged screen copy.
 * - A navigator shows where the view is (`navigatorBox`) and moves it (`panForNavigator`).
 *
 * Pure: no DOM. Unit-tested in canvasView.test.ts.
 */
import { clampPanTo, type Pan } from './gestures';

export interface Size { width: number; height: number }
export interface PixelRect { x: number; y: number; width: number; height: number }

/** True-percentage stops for + and − (as fractions of the original's pixels). */
export const PERCENT_STOPS: readonly number[] = [0.125, 0.25, 1 / 3, 0.5, 2 / 3, 1, 1.5, 2, 3, 4];
/** The most the canvas zooms, as a fraction of the original's pixels. */
export const MOST_PERCENT = 4;
/** Detail tiles are this many original pixels square (the engine's tile size). */
export const TILE = 512;
/** At most this many tiles are asked for at once (a 4K screen at 100% needs about 12). */
export const MOST_TILES = 20;
/**
 * At most this many tiles cover the view, asked for MOST_TILES at a time, middle first (a 2,560 CSS px wide canvas at
 * 100% needs about 28). A wider view keeps its middle ones and the screen words say the rest is the review picture.
 */
export const MOST_COVER = 48;

const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Screen pixels per original pixel at fit: the frame's limit, never above 1 (a small picture is not enlarged). */
export function fitRatio(frame: Size, pixels: Size): number {
  if (!ok(frame.width) || !ok(frame.height) || !ok(pixels.width) || !ok(pixels.height)) return 1;
  return Math.min(1, frame.width / pixels.width, frame.height / pixels.height);
}

/** The picture's size on screen at fit. */
export function fittedSize(pixels: Size, ratio: number): Size {
  return { width: Math.max(1, pixels.width * ratio), height: Math.max(1, pixels.height * ratio) };
}

/** The canvas's largest scale: 400% of the original's pixels, never below fit. */
export const maxScale = (ratio: number) => (ok(ratio) ? Math.max(1, MOST_PERCENT / ratio) : 1);

/** The true percentage shown for a scale ("63%"), rounded. */
export const truePercent = (scale: number, ratio: number) => Math.round((ok(scale) ? scale : 1) * (ok(ratio) ? ratio : 1) * 100);

/** The scale that shows the original at `fraction` of its pixels (1 = 100%), kept between fit and the most. */
export function scaleForPercent(fraction: number, ratio: number): number {
  if (!ok(fraction) || !ok(ratio)) return 1;
  return Math.min(maxScale(ratio), Math.max(1, fraction / ratio));
}

/** The next stop in or out, in true percentages, with fit as a stop of its own. */
export function nextZoomScale(scale: number, ratio: number, direction: 1 | -1): number {
  const r = ok(ratio) ? ratio : 1;
  const current = (ok(scale) ? scale : 1) * r;
  const stops = [...new Set([r, ...PERCENT_STOPS.filter((p) => p > r + 1e-6 && p <= MOST_PERCENT)])].sort((a, b) => a - b);
  const next = direction > 0
    ? stops.find((p) => p > current * 1.01) ?? stops[stops.length - 1]
    : [...stops].reverse().find((p) => p < current * 0.99) ?? stops[0];
  return scaleForPercent(next, r);
}

/** Pan limits for the canvas (the picture may be smaller than the frame). */
export function clampCanvasPan(pan: Pan, scale: number, frame: Size, content: Size, ratio: number): Pan {
  return clampPanTo(pan, scale, frame, content, maxScale(ratio));
}

/**
 * The part of the original on screen, in its pixels. The zoom layer fills the frame, is scaled about its centre by
 * `scale` and moved by `pan`; the fitted picture sits in its middle.
 */
export function visibleRect(frame: Size, pixels: Size, scale: number, pan: Pan): PixelRect | null {
  if (!ok(frame.width) || !ok(frame.height) || !ok(pixels.width) || !ok(pixels.height)) return null;
  const ratio = fitRatio(frame, pixels);
  const s = ok(scale) ? scale : 1;
  // A screen point p (from the frame's centre) is the fitted-picture point (p - pan) / s (from the picture's centre).
  const toPixels = (screen: number, panAxis: number, size: number) => ((screen - panAxis) / s) / ratio + size / 2;
  const x0 = Math.max(0, toPixels(-frame.width / 2, pan.x, pixels.width));
  const x1 = Math.min(pixels.width, toPixels(frame.width / 2, pan.x, pixels.width));
  const y0 = Math.max(0, toPixels(-frame.height / 2, pan.y, pixels.height));
  const y1 = Math.min(pixels.height, toPixels(frame.height / 2, pan.y, pixels.height));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Does the screen show more detail than the review picture holds? Then exact tiles are needed. `shownWidth` is the
 * review picture's width in pixels (the after picture, about 2560 px long edge); `pixelsWidth` is the original's.
 * `dpr` is the screen's device pixels per CSS pixel (2 on a Retina Mac, 3 on many phones): the review picture runs out
 * of detail on device pixels, so a dense screen needs tiles sooner. It only decides when tiles are asked for; what
 * "100%" means (`truePercent`, `scaleForPercent`) stays one original pixel per CSS pixel.
 * Only when zoomed in: at fit the review picture is shown, even on a large dense screen, so just looking at a photo
 * never holds the engine's heavy lock for a full-size develop.
 */
export function needsDetail(scale: number, ratio: number, shownWidth: number, pixelsWidth: number, dpr = 1): boolean {
  if (!ok(scale) || scale <= 1.001) return false;
  if (!ok(shownWidth) || !ok(pixelsWidth) || shownWidth >= pixelsWidth) return false;
  return scale * (ok(ratio) ? ratio : 1) * (ok(dpr) ? dpr : 1) > (shownWidth / pixelsWidth) * 1.05;
}

/** 512² tiles (original pixels, on a fixed grid so a small pan reuses them) covering the visible part. */
export function tileRects(visible: PixelRect, pixels: Size, tile = TILE, most = MOST_TILES): PixelRect[] {
  if (!ok(tile) || !ok(pixels.width) || !ok(pixels.height)) return [];
  const out: PixelRect[] = [];
  const gx0 = Math.floor(visible.x / tile), gx1 = Math.ceil((visible.x + visible.width) / tile);
  const gy0 = Math.floor(visible.y / tile), gy1 = Math.ceil((visible.y + visible.height) / tile);
  // The middle first, so the part the person looks at lands first when the list is cut.
  const cx = (gx0 + gx1 - 1) / 2, cy = (gy0 + gy1 - 1) / 2;
  const cells: { gx: number; gy: number; d: number }[] = [];
  for (let gy = gy0; gy < gy1; gy += 1) for (let gx = gx0; gx < gx1; gx += 1) cells.push({ gx, gy, d: Math.hypot(gx - cx, gy - cy) });
  cells.sort((a, b) => a.d - b.d);
  for (const { gx, gy } of cells.slice(0, most)) {
    const x = gx * tile, y = gy * tile;
    const width = Math.min(tile, pixels.width - x), height = Math.min(tile, pixels.height - y);
    if (width > 0 && height > 0) out.push({ x, y, width, height });
  }
  return out;
}

export interface TilePlan {
  /** The tiles kept for this view (at most MOST_COVER, middle first). */
  rects: PixelRect[];
  /** The next batch to ask for: at most MOST_TILES of `rects` not yet drawn. */
  next: PixelRect[];
  /** Tiles of `rects` not yet drawn: "Refining detail" only while this is above 0. */
  outstanding: number;
  /** Every visible tile is kept and drawn: the whole view is exact detail. */
  covered: boolean;
}

/**
 * Which detail tiles a view needs and which to ask for next (`drawn` says whether a tile has landed). The view is
 * asked for in batches until every kept tile is drawn, so the words never say "Refining" once nothing more is coming,
 * and never claim full detail for tiles that are not kept. Pure.
 */
export function tilePlan(visible: PixelRect, pixels: Size, drawn: (rect: PixelRect) => boolean): TilePlan {
  const all = tileRects(visible, pixels, TILE, Number.POSITIVE_INFINITY);
  const rects = all.slice(0, MOST_COVER);
  const waiting = rects.filter((r) => !drawn(r));
  return { rects, next: waiting.slice(0, MOST_TILES), outstanding: waiting.length, covered: rects.length > 0 && waiting.length === 0 && rects.length === all.length };
}

/** The navigator's box: the visible part as fractions of the whole picture. */
export function navigatorBox(visible: PixelRect | null, pixels: Size): { x: number; y: number; w: number; h: number } {
  if (!visible || !ok(pixels.width) || !ok(pixels.height)) return { x: 0, y: 0, w: 1, h: 1 };
  return { x: visible.x / pixels.width, y: visible.y / pixels.height, w: visible.width / pixels.width, h: visible.height / pixels.height };
}

/** The pan that puts the picture's point at fractions (fx, fy) in the frame's middle, kept inside the limits. */
export function panForNavigator(fx: number, fy: number, scale: number, frame: Size, content: Size, ratio: number): Pan {
  const s = ok(scale) ? scale : 1;
  const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
  const pan = { x: -(clamp01(fx) - 0.5) * content.width * s, y: -(clamp01(fy) - 0.5) * content.height * s };
  return clampCanvasPan(pan, s, frame, content, ratio);
}

/**
 * The canvas as the Edit screen knows it: the frame, the original's pixels, the fit ratio, the fitted picture, and the
 * working copy on screen (`shown`, the review picture's own pixels; null until it has loaded).
 */
export interface ViewGeometry { frame: Size; pixels: Size; ratio: number; content: Size; shown?: Size | null }

export interface EyeZoomView {
  scale: number;
  pan: Pan;
  /** The true percentage the view shows (what the words say), never above 100. */
  percent: number;
  /** Stopped short of 100% because no detail tiles can be made and the working copy holds no more pixels. */
  capped: boolean;
}

/**
 * Zoom to eye's view of `target` (picture fractions): 100% of the original's pixels, never more (owner, 30 Nov 2026: V2
 * "landed too zoomed in"), never below fit (a small picture stays at fit, which is already 100%), and panned no further
 * than the canvas allows, so an eye in a corner never leaves empty canvas beside the photo.
 * When no detail tiles can be made (`tilesPossible` false: an unreadable photo, a failed edit or failed full detail), it
 * stops where the working copy has one pixel per device pixel (`dpr`), min(1, shown / (pixels × dpr)), so a copy is
 * never stretched past its own pixels silently: `capped` says so. That holds when the copy is all the canvas knows (a
 * failed edit has no develop size, so `pixels` is the copy): on a 2x screen it stops at 50%, not 100%. Pure.
 */
export function eyeZoomView(target: { x: number; y: number }, geometry: ViewGeometry, { dpr = 1, tilesPossible }: { dpr?: number; tilesPossible: boolean }): EyeZoomView {
  const { frame, pixels, ratio, content, shown } = geometry;
  let fraction = 1;
  if (!tilesPossible) {
    const density = ok(dpr) ? dpr : 1;
    const holds = !shown || !ok(shown.width) || !ok(pixels.width) ? 0 : shown.width / (pixels.width * density);
    fraction = Math.min(1, holds);
  }
  const capped = fraction < 1 - 1e-9;
  const scale = fraction > 0 ? scaleForPercent(fraction, ratio) : 1;
  if (scale <= 1.001) return { scale: 1, pan: { x: 0, y: 0 }, percent: truePercent(1, ratio), capped };
  return { scale, pan: panForNavigator(target.x, target.y, scale, frame, content, ratio), percent: truePercent(scale, ratio), capped };
}

/** Arrow keys on the navigator move the view by a tenth of the frame (Shift: half). */
export function nudgePan(pan: Pan, key: string, big: boolean, frame: Size): Pan | null {
  const step = (big ? 0.5 : 0.1);
  const dx = key === 'ArrowLeft' ? 1 : key === 'ArrowRight' ? -1 : 0;
  const dy = key === 'ArrowUp' ? 1 : key === 'ArrowDown' ? -1 : 0;
  if (!dx && !dy) return null;
  return { x: pan.x + dx * frame.width * step, y: pan.y + dy * frame.height * step };
}
