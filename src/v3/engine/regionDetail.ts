/**
 * The 100% detail view's region develop (pure; regionDetail.test.ts). Owner, 1 Dec 2026: "100% detail on screen is only
 * needed for the zoomed in area, not the whole image … develop in full just the viewport and maybe the subject area and
 * 30% either side, so that it's as quick as possible to use."
 *
 * Instead of developing the whole RAW at full size (about a minute for a 45 MP frame in the browser), the detail view
 * asks the decoder for one region of the full-size develop (crates/kestrel-raw `RegionDevelop`): the tiles on screen and
 * a nearby subject's box, each with 30% more on every side, plus room for the edit's own filters. Distant subject
 * prefetch is bounded so it cannot turn a small viewport into a nearly full-frame request. Panning past it develops
 * the next region (the decoder keeps the file open, so that is only the region's own work). Exports still develop the
 * whole picture.
 *
 * Used only where the edit is the same on part of the picture as on the whole: no own (camera-aware) denoise or heal
 * (they read the whole frame), no denoise zones, and a finish that is already tile-safe (master16 `finishTileSafe`).
 * Anything else keeps the whole-picture detail develop, so the picture is never different from what it should be.
 */
import { recoveryEvOf } from '../../core/highlightRecovery';
import { finishTileSafe } from '../../core/master16';
import { hasDenoiseZones } from '../../core/denoiseZones';
import { ownDenoiseStrength } from '../../core/noiseReduction';
import type { PhotoEdit } from '../../core/photoEdits';
import type { PixelSize } from './rawSource';
import type { V3Box, V3PixelRect } from '../contract';

/** Room added on each side of the wanted area: 30% of its width and height (the owner's "30% either side"). */
export const REGION_PAD = 0.3;
/** At least this many pixels of context the staged edit (lens geometry, colour and luminance denoise, detail) may read. */
export const REGION_MARGIN_MIN = 256;
/** Optional subject prefetch may at most double the viewport's developed pixel area, including filter context. */
export const SUBJECT_PREFETCH_AREA_FACTOR = 2;

/** The edit gives the same pixels on part of the picture as on the whole, so a region develop can carry it. */
export function regionSafe(recipe: PhotoEdit): boolean {
  // The region develop is the default develop: with the highlights brought back (highlightRecovery.ts) the 100% view
  // develops the whole picture with them instead, so it matches the editing copy and the export.
  if (recoveryEvOf(recipe) !== undefined) return false;
  // Geometric lens correction fits the entire image and may sample beyond this region. The regional browser path
  // cannot reproduce either part; desktop area staging corrects the full frame first and can still use a region.
  if (recipe.lens?.distortion || recipe.lens?.profile?.distortion) return false;
  if (ownDenoiseStrength(recipe) > 0) return false;
  if (recipe.heal && recipe.heal.length > 0) return false;
  if (hasDenoiseZones(recipe.denoiseZones)) return false;
  return finishTileSafe(recipe);
}

/**
 * The desktop app's region: the whole picture is developed (natively, a few seconds) and the slow, whole-frame part of
 * the stage reads all of it (lens, fringes, healing; the own denoise's noise model and guard), but only the own-denoise
 * tiles touching the region are run, and the colour and luminance noise reduction run on the region cut out
 * (master16.ts editStageRgb16Area). So own denoise, healing and the highlights brought back are all fine here. Denoise
 * zones keep the whole-picture stage, as they do for the browser's region (not yet checked region by region), and so
 * does a finish that is not tile-safe.
 */
export function areaSafe(recipe: PhotoEdit): boolean {
  if (hasDenoiseZones(recipe.denoiseZones)) return false;
  return finishTileSafe(recipe);
}

/** Context kept around a region for the staged edit: 3% of the long edge (lens geometry moves corners that far), at least REGION_MARGIN_MIN. */
export function regionMargin(full: PixelSize): number {
  return Math.max(REGION_MARGIN_MIN, Math.ceil(0.03 * Math.max(full.width, full.height)));
}

const clip = (full: PixelSize, x0: number, y0: number, x1: number, y1: number): V3PixelRect => {
  const x = Math.max(0, Math.floor(x0)), y = Math.max(0, Math.floor(y0));
  const right = Math.min(full.width, Math.ceil(x1)), bottom = Math.min(full.height, Math.ceil(y1));
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
};

/** `rect` with REGION_PAD of its own size added on each side, clipped to the picture. */
export function padded(rect: V3PixelRect, full: PixelSize, pad = REGION_PAD): V3PixelRect {
  const dx = rect.width * pad, dy = rect.height * pad;
  return clip(full, rect.x - dx, rect.y - dy, rect.x + rect.width + dx, rect.y + rect.height + dy);
}

/**
 * The region to develop for these tiles: the tiles' extent and the subject's box (fractions of the upright picture; null
 * when there is none), each padded 30% on every side, then widened by the edit's context margin. If including
 * the subject would exceed the viewport area budget, develop only the viewport; a later pan can request the subject.
 */
export function regionFor(rects: readonly V3PixelRect[], subject: V3Box | null, full: PixelSize): V3PixelRect | null {
  const parts: V3PixelRect[] = [];
  const wanted = rects.filter((r) => r.width > 0 && r.height > 0);
  if (wanted.length) {
    const x0 = Math.min(...wanted.map((r) => r.x)), y0 = Math.min(...wanted.map((r) => r.y));
    const x1 = Math.max(...wanted.map((r) => r.x + r.width)), y1 = Math.max(...wanted.map((r) => r.y + r.height));
    parts.push(padded(clip(full, x0, y0, x1, y1), full));
  }
  const viewport = parts.find((p) => p.width > 0 && p.height > 0);
  if (subject && subject.w > 0 && subject.h > 0) {
    parts.push(padded(clip(full, subject.x * full.width, subject.y * full.height, (subject.x + subject.w) * full.width, (subject.y + subject.h) * full.height), full));
  }
  const usable = parts.filter((p) => p.width > 0 && p.height > 0);
  if (!usable.length) return null;
  const m = regionMargin(full);
  const x0 = Math.min(...usable.map((r) => r.x)), y0 = Math.min(...usable.map((r) => r.y));
  const x1 = Math.max(...usable.map((r) => r.x + r.width)), y1 = Math.max(...usable.map((r) => r.y + r.height));
  const combined = clip(full, x0 - m, y0 - m, x1 + m, y1 + m);
  if (viewport && usable.length > 1) {
    const visible = clip(full, viewport.x - m, viewport.y - m, viewport.x + viewport.width + m, viewport.y + viewport.height + m);
    if (combined.width * combined.height > SUBJECT_PREFETCH_AREA_FACTOR * visible.width * visible.height) return visible;
  }
  return combined;
}

/**
 * The developed region holds every one of these tiles with the edit's context around it (none needed at the picture's
 * own edges, where the whole picture has none either).
 */
export function regionCovers(region: V3PixelRect, rects: readonly V3PixelRect[], full: PixelSize): boolean {
  const m = regionMargin(full);
  const left = region.x === 0 ? 0 : region.x + m;
  const top = region.y === 0 ? 0 : region.y + m;
  const right = region.x + region.width === full.width ? full.width : region.x + region.width - m;
  const bottom = region.y + region.height === full.height ? full.height : region.y + region.height - m;
  return rects.every((r) => r.x >= left && r.y >= top && r.x + r.width <= right && r.y + r.height <= bottom);
}
