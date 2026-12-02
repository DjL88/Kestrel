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
/**
 * At most this many tiles are asked for at once. A 4K screen at 100% needs about 12; between Fit and 100% each tile is
 * made at its detail step (detailStep), so it covers 256 to 512 device pixels a side and a 2880 × 1620 screen needs at
 * most about 40.
 */
export const MOST_TILES = 48;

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
 * of detail on device pixels, so a dense screen needs tiles sooner. It only decides when tiles are asked for. What
 * "100%" means is set by the ratio the caller gives `truePercent`, `scaleForPercent` and `maxScale`: Edit passes the
 * percent ratio (fit ratio times dpr), so 100% is one original pixel per device pixel (EditPicture `CanvasGeometry`).
 * Only when zoomed in: at fit the review picture is shown, even on a large dense screen, so just looking at a photo
 * never holds the engine's heavy lock for a full-size develop.
 */
export function needsDetail(scale: number, ratio: number, shownWidth: number, pixelsWidth: number, dpr = 1): boolean {
  if (!ok(scale) || scale <= 1.001) return false;
  if (!ok(shownWidth) || !ok(pixelsWidth) || shownWidth >= pixelsWidth) return false;
  // Any enlargement of the review picture on device pixels (beyond rounding) asks for tiles.
  return scale * (ok(ratio) ? ratio : 1) * (ok(dpr) ? dpr : 1) > (shownWidth / pixelsWidth) * 1.001;
}

/**
 * The detail step for a view: how many original pixels (per side) one tile pixel stands for, a power of two. Between
 * Fit and 100% tiles are made at the coarsest step that still gives at least one tile pixel per device pixel, so the
 * screen never enlarges them and a 33% or 50% view needs about as many tiles as 100% does (the worker shrinks the
 * full-size stage by the step, as the working copy is shrunk, then finishes it at that size). `devicePerOriginal` is
 * device pixels per original pixel: zoom × fit ratio × devicePixelRatio. 1 at 1:1 on device pixels and closer.
 */
export function detailStep(devicePerOriginal: number): number {
  if (!ok(devicePerOriginal) || devicePerOriginal >= 1) return 1;
  let step = 1;
  while (step * 2 * devicePerOriginal <= 1 + 1e-9 && step < 64) step *= 2;
  return step;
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

/**
 * The generation detail tiles belong to: one photo, one render and one step. Tiles of another generation never fit
 * (another photo, an older recipe, or a step whose tiles cover another area at another density).
 */
export function tileGeneration(id: string, seq: number, step: number): string {
  return `${id}|${seq}|${step}`;
}

/**
 * The tiles still to ask for: those in `rects` not yet held for this generation. Tiles held for another generation
 * count as none, so a tile on the new grid whose origin matches an old one is still asked for.
 */
export function tilesToAsk(rects: readonly PixelRect[], held: { generation: string; origins: { has(key: string): boolean } }, generation: string): PixelRect[] {
  if (held.generation !== generation) return [...rects];
  return rects.filter((r) => !held.origins.has(`${r.x},${r.y}`));
}

/**
 * Where tiles (original pixels) land on a screen-space canvas of the frame, in device pixels, on whole device pixels:
 * the same mapping as `visibleRect` (a screen point p from the frame's centre is the fitted-picture point (p - pan) / scale),
 * times `dpr`. Each tile's edges are rounded, so neighbours meet without gaps, and at 100% (scale x ratio x dpr = 1) a
 * tile is exactly its own size: copied pixel for pixel, never resampled.
 */
export function tileScreenRects(rects: readonly PixelRect[], pixels: Size, frame: Size, zoom: { scale: number; pan: Pan }, ratio: number, dpr: number): PixelRect[] {
  const k = (ok(zoom.scale) ? zoom.scale : 1) * (ok(ratio) ? ratio : 1) * (ok(dpr) ? dpr : 1);
  const cx = (frame.width / 2 + zoom.pan.x) * dpr, cy = (frame.height / 2 + zoom.pan.y) * dpr;
  const at = (v: number, size: number, centre: number) => centre + (v - size / 2) * k;
  // At 100% the edges are whole numbers apart, so one rounding of the origin keeps every tile exactly its own size.
  const ox = Math.round(at(0, pixels.width, cx)), oy = Math.round(at(0, pixels.height, cy));
  return rects.map((r) => {
    const x0 = ox + Math.round(r.x * k), y0 = oy + Math.round(r.y * k);
    const x1 = ox + Math.round((r.x + r.width) * k), y1 = oy + Math.round((r.y + r.height) * k);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  });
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

/** Arrow keys on the navigator move the view by a tenth of the frame (Shift: half). */
export function nudgePan(pan: Pan, key: string, big: boolean, frame: Size): Pan | null {
  const step = (big ? 0.5 : 0.1);
  const dx = key === 'ArrowLeft' ? 1 : key === 'ArrowRight' ? -1 : 0;
  const dy = key === 'ArrowUp' ? 1 : key === 'ArrowDown' ? -1 : 0;
  if (!dx && !dy) return null;
  return { x: pan.x + dx * frame.width * step, y: pan.y + dy * frame.height * step };
}

/**
 * Zoom that carries over to the next photo (owner, 2 Dec 2026: "Can zoom maintain between photos? I think LRc does
 * that"): the true percentage and the point of the picture in the middle of the frame, as fractions of the picture, so
 * stepping through a burst at 100% compares the same spot. Null at fit (Fit stays Fit).
 */
export interface KeptView { percent: number; fx: number; fy: number }

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);

/** The view to carry from a photo: its percent (scale × ratio) and the picture point at the frame's middle. */
export function keptViewOf(zoom: { scale: number; pan: Pan }, geometry: { content: Size; ratio: number } | null): KeptView | null {
  if (!geometry || !ok(zoom.scale) || zoom.scale <= 1.001 || !ok(geometry.ratio)) return null;
  const { content } = geometry;
  if (!ok(content.width) || !ok(content.height)) return null;
  const s = zoom.scale;
  return { percent: s * geometry.ratio, fx: clamp01(0.5 - zoom.pan.x / (content.width * s)), fy: clamp01(0.5 - zoom.pan.y / (content.height * s)) };
}

/**
 * The same view on another photo (another size, shape or crop): the same true percentage, kept between that photo's fit
 * and the most, and the same relative point in the middle, moved only as far as needed to stay inside the picture.
 */
export function zoomForKept(kept: KeptView, geometry: { frame: Size; content: Size; ratio: number }): { scale: number; pan: Pan } {
  const scale = scaleForPercent(kept.percent, geometry.ratio);
  if (scale <= 1.001) return { scale: 1, pan: { x: 0, y: 0 } };
  return { scale, pan: panForNavigator(kept.fx, kept.fy, scale, geometry.frame, geometry.content, geometry.ratio) };
}

/**
 * The compare line is a share of the viewport (owner, 2 Dec: it stays put while you zoom, and you drag it across the
 * screen). Where it falls on the fitted picture, as a share of the picture's width (0–100, clamped): a screen point p
 * from the frame's centre is the picture point (p - pan) / scale from the picture's centre.
 */
export function compareOnPicture(percent: number, frameWidth: number, contentWidth: number, scale: number, panX: number): number {
  if (!(frameWidth > 0) || !(contentWidth > 0)) return percent;
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const fromCentre = (percent / 100 - 0.5) * frameWidth;
  const onPicture = (fromCentre - panX) / s + contentWidth / 2;
  return Math.max(0, Math.min(100, (onPicture / contentWidth) * 100));
}
