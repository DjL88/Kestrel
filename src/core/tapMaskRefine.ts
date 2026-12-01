/**
 * Tap an area, after the subject outline pack (SAM 2.1) has answered the taps: our own classical steps tie its mask to
 * the photo, the same ones the automatic subject outline uses (src/core/subjectMaskFusion.ts):
 *   1. keep the pieces a tap that adds landed on (or next to), so a speck elsewhere in the frame is not selected;
 *      a tap that takes away always wins over the model at the point it was given;
 *   2. fill small enclosed holes (a glint in an eye, a gap between feathers);
 *   3. tie the edge to the photo with the colour guided filter, only in a narrow band round it.
 * Pure: no model, no DOM. Unit-tested in tapMaskRefine.test.ts.
 */
import { components, fillSmallHoles, HOLE_MAX, refineEdge } from './subjectMaskFusion';

export interface TapPoint { x: number; y: number; add: boolean }

export interface TapMaskInput {
  w: number;
  h: number;
  /** 1 inside, 0 outside, row by row (the model's mask at mask size). */
  data: Uint8Array;
  /** The model's soft edge (0..255), when it gave one. */
  soft?: Uint8Array;
}

export interface RefinedTapMask { w: number; h: number; data: Uint8Array; soft: Uint8Array; coverage: number }

/** How far (as a share of the long edge) a tap may land from a piece and still pick it: a tap on the very edge. */
export const TAP_REACH = 0.02;

/** The piece label at a tap, or the nearest piece within TAP_REACH; 0 when there is none. */
export function pieceAt(labels: Int32Array, w: number, h: number, fx: number, fy: number, reach = TAP_REACH): number {
  const cx = Math.min(w - 1, Math.max(0, Math.floor(fx * w))), cy = Math.min(h - 1, Math.max(0, Math.floor(fy * h)));
  if (labels[cy * w + cx]) return labels[cy * w + cx];
  const r = Math.max(1, Math.round(reach * Math.max(w, h)));
  let best = 0, bestD = Infinity;
  for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y += 1) {
    for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x += 1) {
      const id = labels[y * w + x];
      if (!id) continue;
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d <= r * r && d < bestD) { bestD = d; best = id; }
    }
  }
  return best;
}

/**
 * The pieces of `data` that the adding taps chose, with small holes filled. When no adding tap reaches any piece (the
 * model answered next to the taps), the largest piece is kept rather than nothing. A disc round each tap that takes
 * away is cleared, as the person asked. Null when nothing is left.
 */
export function keepTappedPieces(data: Uint8Array, w: number, h: number, taps: readonly TapPoint[]): Uint8Array | null {
  const { labels, sizes } = components(data, w, h);
  if (sizes.length <= 1) return null;
  const keep = new Uint8Array(sizes.length);
  let any = false;
  for (const tap of taps) {
    if (!tap.add) continue;
    const id = pieceAt(labels, w, h, tap.x, tap.y);
    if (id) { keep[id] = 1; any = true; }
  }
  if (!any) {
    let largest = 0;
    for (let id = 1; id < sizes.length; id += 1) if (!largest || sizes[id] > sizes[largest]) largest = id;
    if (largest) keep[largest] = 1;
  }
  let out: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) if (labels[i] && keep[labels[i]]) out[i] = 1;
  out = fillSmallHoles(out, w, h, HOLE_MAX);
  const r = Math.max(1, Math.round(TAP_REACH * Math.max(w, h)));
  for (const tap of taps) {
    if (tap.add) continue;
    const cx = Math.floor(tap.x * w), cy = Math.floor(tap.y * h);
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y += 1) {
      for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x += 1) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) out[y * w + x] = 0;
    }
  }
  let inside = 0;
  for (let i = 0; i < out.length; i += 1) inside += out[i];
  return inside ? out : null;
}

/**
 * The model's tap mask refined on the photo (`rgba` at the mask's own size). Null when the taps leave nothing, so the
 * caller says so rather than keeping an empty area.
 */
export function refineTapMask(mask: TapMaskInput, rgba: Uint8ClampedArray, taps: readonly TapPoint[]): RefinedTapMask | null {
  const { w, h } = mask;
  if (w < 1 || h < 1 || mask.data.length !== w * h || rgba.length !== w * h * 4) return null;
  const kept = keepTappedPieces(mask.data, w, h, taps);
  if (!kept) return null;
  const soft = mask.soft && mask.soft.length === w * h ? mask.soft : null;
  const weights = refineEdge(kept, soft, rgba, w, h);
  const outData = new Uint8Array(w * h), outSoft = new Uint8Array(w * h);
  let inside = 0;
  for (let i = 0; i < w * h; i += 1) {
    const v = Math.min(1, Math.max(0, weights[i]));
    outSoft[i] = Math.round(v * 255);
    if (v >= 0.5) { outData[i] = 1; inside += 1; }
  }
  return inside ? { w, h, data: outData, soft: outSoft, coverage: inside / (w * h) } : null;
}

/** Intersection over union of two binary masks of the same size (0 when both are empty). For the proof spec and tests. */
export function maskIou(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] > 0, y = b[i] > 0;
    if (x && y) both += 1;
    if (x || y) either += 1;
  }
  return either ? both / either : 0;
}
