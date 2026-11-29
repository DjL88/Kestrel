import { bandLimit, guidedFilterColour } from './guidedFilter';
import type { samMaskToGrid } from './tapSelectMask';

/** The soft-mask shape tap to select stores (w, h, data, score, coverage, soft), so both tools share one storage path. */
export type StoredSelection = Parameters<typeof samMaskToGrid>[0];

/**
 * Select similar area: a tap grows a region of connected pixels whose colour and brightness are close to the tapped
 * spot, and it stops where the picture changes sharply (an edge). No model is used and nothing is recognised, so the
 * result is only what it says: an area of similar colour and brightness. It is stored like a tap-to-select result (a
 * soft mask that becomes the reversible subject-kind mask), always with low confidence.
 *
 * Two ways to grow:
 * - 'object' (the default everywhere): each pixel must stay close to the tapped spot's own colour, and the step from its
 *   neighbour must be small. It stops at most edges, and it refuses to spread over more than OBJECT_SHARE_CAP of the
 *   photo, because an area that large is almost never the patch the person meant.
 * - 'background' (the person's explicit choice, "Sky or background"): it follows gentle changes, such as a sky gradient,
 *   as long as each step is small and the colour has not drifted far. It can spread far on a subject, so it is never
 *   chosen for the person.
 *
 * Distances are CIE76 ΔE in CIELAB (D65), on a picture lightly smoothed (3 × 3) so sensor noise does not stop the grow.
 *
 * The soft edge is refined against the photo's colour with the band-limited colour guided filter (guidedFilter.ts),
 * only in the one- or two-pixel band where the area is unsure, so the stored edge sits between pixels where the photo's
 * own edge is. It moves the edge slightly; it cannot add parts the grow missed. On a paired synthetic bench (34 textured,
 * anti-aliased discs at 384 × 256) it lowered the mean error in the edge band from 0.32 to 0.24 and was better in 33 of
 * 34. A synthetic regression figure, not a measured accuracy on photographs.
 */

export type SimilarScope = 'object' | 'background';

/** The long edge the photo is read at for this tool. Enough for a mask grid of 384 cells and a fine outline. */
export const SIMILAR_EDGE = 768;
/** 'object' refuses an area larger than this share of the photo. */
export const OBJECT_SHARE_CAP = 0.6;
/** An area larger than this share of the photo is reported in plain words. */
export const LARGE_SHARE = 0.6;
/** Seed statistics come from a window of (2 × SEED_RADIUS + 1)² pixels round the tap. */
export const SEED_RADIUS = 3;
/** 'background' lets the colour drift this far (ΔE) from the tapped spot. */
export const BACKGROUND_DRIFT = 28;
/** The smallest step (ΔE) 'background' always allows between neighbours. */
export const BACKGROUND_STEP = 2.2;

/** A tap as shares (0 to 1) of the framed photo. */
export interface SimilarTap { x: number; y: number; add: boolean; scope?: SimilarScope }

/** The photo, prepared once: smoothed CIELAB planes, row by row, and the photo's own pixels for the edge step. */
export interface SimilarImage { width: number; height: number; L: Float32Array; a: Float32Array; b: Float32Array; rgba: ArrayLike<number> }

/** The colour guided filter's window half-size and edge strength for the soft edge (see the bench above). */
export const EDGE_RADIUS = 2;
export const EDGE_EPSILON = 1e-3;

/** One tap's grown area. `capped` when 'object' reached its share cap (the area is then refused). */
export interface GrownArea { region: Uint8Array; area: number; capped: boolean }

export interface SimilarSelection {
  /** The selection as tap-to-select stores it. score is 0: there is no model and so no predicted quality. */
  mask: StoredSelection;
  /** Share of the photo selected, 0 to 1. */
  share: number;
  /** 'spreads': a tap in 'object' (adding or removing) spread past OBJECT_SHARE_CAP, so nothing was changed. */
  refused: null | 'spreads';
}

const SRGB_TO_LINEAR = (() => {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    table[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  return table;
})();

const labF = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

/** Prepare an RGBA picture (sRGB, 8 bits) for growing: CIELAB, then a 3 × 3 box smoothing of each plane. */
export function prepareSimilarImage(width: number, height: number, rgba: ArrayLike<number>): SimilarImage {
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0) || rgba.length !== width * height * 4) {
    throw new RangeError('The picture has no valid size.');
  }
  const n = width * height;
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = SRGB_TO_LINEAR[rgba[i * 4] & 255], g = SRGB_TO_LINEAR[rgba[i * 4 + 1] & 255], bl = SRGB_TO_LINEAR[rgba[i * 4 + 2] & 255];
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * bl) / 0.95047;
    const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * bl;
    const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * bl) / 1.08883;
    const fx = labF(x), fy = labF(y), fz = labF(z);
    L[i] = 116 * fy - 16; A[i] = 500 * (fx - fy); B[i] = 200 * (fy - fz);
  }
  return { width, height, L: box3(L, width, height), a: box3(A, width, height), b: box3(B, width, height), rgba };
}

/** 3 × 3 box mean, clipped at the borders. */
function box3(plane: Float32Array, w: number, h: number): Float32Array {
  const rows = new Float32Array(plane.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let sum = plane[i], count = 1;
    if (x > 0) { sum += plane[i - 1]; count++; }
    if (x < w - 1) { sum += plane[i + 1]; count++; }
    rows[i] = sum / count;
  }
  const out = new Float32Array(plane.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let sum = rows[i], count = 1;
    if (y > 0) { sum += rows[i - w]; count++; }
    if (y < h - 1) { sum += rows[i + w]; count++; }
    out[i] = sum / count;
  }
  return out;
}

/** The tapped spot's mean colour and spread (root-mean-square ΔE from that mean) over the seed window. */
export function seedStats(image: SimilarImage, px: number, py: number): { L: number; a: number; b: number; sd: number } {
  const { width: w, height: h, L, a, b } = image;
  let sL = 0, sa = 0, sb = 0, count = 0;
  const x0 = Math.max(0, px - SEED_RADIUS), x1 = Math.min(w - 1, px + SEED_RADIUS);
  const y0 = Math.max(0, py - SEED_RADIUS), y1 = Math.min(h - 1, py + SEED_RADIUS);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * w + x; sL += L[i]; sa += a[i]; sb += b[i]; count++; }
  const mL = sL / count, ma = sa / count, mb = sb / count;
  let sq = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * w + x;
    sq += (L[i] - mL) ** 2 + (a[i] - ma) ** 2 + (b[i] - mb) ** 2;
  }
  return { L: mL, a: ma, b: mb, sd: Math.sqrt(sq / count) };
}

/** How far the colour may be from the tapped spot (ΔE), from the spot's own spread: textured spots allow more. */
export const seedTolerance = (sd: number) => Math.min(25, Math.max(8, 2.5 * sd + 4));

const pixelOf = (image: SimilarImage, share: number, size: number) =>
  Math.max(0, Math.min(size - 1, Math.floor((Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0) * size)));

/** Grow one tap's area (4-connected), then fill the holes it encloses (see fillHoles). */
export function growSimilar(image: SimilarImage, tap: Pick<SimilarTap, 'x' | 'y' | 'scope'>): GrownArea {
  const { width: w, height: h, L, a, b } = image;
  const n = w * h;
  const px = pixelOf(image, tap.x, w), py = pixelOf(image, tap.y, h);
  const seed = seedStats(image, px, py);
  const tolerance = seedTolerance(seed.sd);
  const background = tap.scope === 'background';
  const drift = background ? Math.max(BACKGROUND_DRIFT, tolerance) : tolerance;
  const step = background ? Math.min(0.6 * tolerance, Math.max(BACKGROUND_STEP, 1.5 * seed.sd)) : 0.6 * tolerance;
  const drift2 = drift * drift, step2 = step * step;
  const cap = background ? n : Math.floor(OBJECT_SHARE_CAP * n);
  const region = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const start = py * w + px;
  region[start] = 1; queue[tail++] = start;
  let area = 1;
  let capped = false;
  const consider = (from: number, to: number) => {
    if (region[to]) return;
    const dL = L[to] - seed.L, da = a[to] - seed.a, db = b[to] - seed.b;
    if (dL * dL + da * da + db * db > drift2) return;
    const sL = L[to] - L[from], sa = a[to] - a[from], sb = b[to] - b[from];
    if (sL * sL + sa * sa + sb * sb > step2) return;
    region[to] = 1; queue[tail++] = to; area++;
  };
  while (head < tail) {
    if (area > cap) { capped = true; break; }
    const i = queue[head++];
    const x = i % w;
    if (x > 0) consider(i, i - 1);
    if (x < w - 1) consider(i, i + 1);
    if (i >= w) consider(i, i - w);
    if (i < n - w) consider(i, i + w);
  }
  if (capped) return { region, area, capped };
  area += fillHoles(region, w, h, holeLimit(n, area, background));
  return { region, area, capped: false };
}

/** Holes up to this share of the photo are filled in 'object' (and never more than OBJECT_HOLE_OF_AREA of the area). */
export const OBJECT_HOLE_OF_PHOTO = 0.003;
export const OBJECT_HOLE_OF_AREA = 0.15;

/**
 * The largest hole (pixels) a grow fills. 'object' fills a small hole inside the area, such as a darker eye or a
 * highlight on a body: at most OBJECT_HOLE_OF_AREA of the area and at most OBJECT_HOLE_OF_PHOTO of the photo, so a
 * subject the area surrounds (a bird inside a patch of grass) stays out. A subject smaller than about 0.3% of the photo
 * can still be taken in with its patch, which is one reason the area is always marked approximate. 'background' fills
 * only specks, so a bird in the sky stays out.
 */
export function holeLimit(n: number, area: number, background: boolean): number {
  const speck = Math.max(4, Math.round(0.0005 * n));
  return background ? speck : Math.max(speck, Math.min(Math.round(OBJECT_HOLE_OF_AREA * area), Math.round(OBJECT_HOLE_OF_PHOTO * n)));
}

/**
 * Fill each hole of `region` (an enclosed area not in it, 4-connected, not touching the picture's edge) of at most
 * `maxHole` pixels. Works in place and returns how many pixels were added.
 */
export function fillHoles(region: Uint8Array, w: number, h: number, maxHole: number): number {
  const n = w * h;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  const members: number[] = [];
  let added = 0;
  for (let startAt = 0; startAt < n; startAt++) {
    if (region[startAt] || seen[startAt]) continue;
    let head = 0, tail = 0;
    queue[tail++] = startAt; seen[startAt] = 1;
    let touchesEdge = false;
    members.length = 0;
    while (head < tail) {
      const i = queue[head++];
      const x = i % w, y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesEdge = true;
      if (!touchesEdge && members.length <= maxHole) members.push(i);
      const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of next) if (j >= 0 && !region[j] && !seen[j]) { seen[j] = 1; queue[tail++] = j; }
    }
    if (!touchesEdge && tail <= maxHole) { for (const i of members) region[i] = 1; added += tail; }
  }
  return added;
}

/**
 * A soft edge for the binary area, 0 to 255, so the stored grid follows the edge between pixels: a 3 × 3 box mean of the
 * area, then, with the photo given, the colour guided filter in the band where that mean is unsure (0.03 to 0.97). The
 * filter runs on the area's own rectangle with room for its window, not the whole photo.
 */
export function softEdge(region: Uint8Array, w: number, h: number, photo?: Pick<SimilarImage, 'rgba'>): Uint8Array {
  const plane = new Float32Array(region.length);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < region.length; i++) {
    plane[i] = region[i];
    if (region[i]) { const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const smooth = box3(plane, w, h);
  const out = new Uint8Array(region.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(smooth[i] * 255);
  if (!photo || x1 < 0) return out;
  const pad = 2 * EDGE_RADIUS + 2;
  const cx = Math.max(0, x0 - pad), cy = Math.max(0, y0 - pad);
  const cw = Math.min(w, x1 + 1 + pad) - cx, ch = Math.min(h, y1 + 1 + pad) - cy;
  const coarse = new Float32Array(cw * ch);
  const guide: [Float32Array, Float32Array, Float32Array] = [new Float32Array(cw * ch), new Float32Array(cw * ch), new Float32Array(cw * ch)];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const j = y * cw + x, i = (cy + y) * w + cx + x;
    coarse[j] = smooth[i];
    for (let c = 0; c < 3; c++) guide[c][j] = (photo.rgba[i * 4 + c] & 255) / 255;
  }
  const refined = guidedFilterColour(guide, coarse, cw, ch, EDGE_RADIUS, EDGE_EPSILON);
  if (!refined) return out;
  const kept = bandLimit(coarse, refined, 0.03, 0.97);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) out[(cy + y) * w + cx + x] = Math.round(kept[y * cw + x] * 255);
  return out;
}

/** A key for one tap's grow, so a session can keep grows it has already made. */
export const growKey = (tap: SimilarTap) => `${tap.x.toFixed(5)},${tap.y.toFixed(5)},${tap.scope ?? 'object'}`;

/**
 * One area from all of its taps: the union of every adding tap's grow, minus the union of every removing tap's grow,
 * the same way tap to select reads all of a subject's taps together. `cache` keeps grows by growKey between taps.
 */
export function selectSimilar(image: SimilarImage, taps: readonly SimilarTap[], cache?: Map<string, GrownArea>): SimilarSelection {
  const { width: w, height: h } = image;
  const n = w * h;
  const grow = (tap: SimilarTap) => {
    const key = growKey(tap);
    const kept = cache?.get(key);
    if (kept) return kept;
    const made = growSimilar(image, tap);
    cache?.set(key, made);
    return made;
  };
  const data = new Uint8Array(n);
  const empty = (): SimilarSelection => ({ mask: { w, h, data, score: 0, coverage: 0, soft: new Uint8Array(n) }, share: 0, refused: null });
  if (!taps.some((tap) => tap.add)) return empty();
  for (const tap of taps) {
    const grown = grow(tap);
    if (grown.capped) return { ...empty(), refused: 'spreads' };
  }
  for (const tap of taps) if (tap.add) { const { region } = grow(tap); for (let i = 0; i < n; i++) data[i] |= region[i]; }
  for (const tap of taps) if (!tap.add) {
    const { region } = grow(tap);
    for (let i = 0; i < n; i++) if (region[i]) data[i] = 0;
  }
  let count = 0;
  for (let i = 0; i < n; i++) count += data[i];
  if (!count) return empty();
  const share = count / n;
  return { mask: { w, h, data, score: 0, coverage: share, soft: softEdge(data, w, h, image) }, share, refused: null };
}
