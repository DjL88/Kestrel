/**
 * Shared maths for InFlight's one-click Effects. Every effect is a pure function on a 16-bit RGB picture (display-encoded,
 * the same layout as master16's Rgb16Image) plus, where needed, a soft subject mask (0 background to 1 subject).
 *
 * Nothing here is learned or generated: only classical filtering (box, line, radial blurs), push-pull diffusion to fill
 * behind a subject, and compositing. Spatial sizes are given in per cent of the photo's long edge, so the same recipe
 * gives the same look on a 2048 px preview and on the full-size export.
 */
import { guidedFilter } from '../guidedFilter';
import { fullContext, lumaFromRgb16, maskAlpha } from '../masks';
import type { Mask } from '../maskTypes';
import type { Rgb16Image } from '../master16';

export type EffectImage = Rgb16Image;
export type MaskConfidence = 'high' | 'medium' | 'low';

/** A soft subject mask at the picture's size: 1 is subject, 0 is background. */
export interface EffectMask { width: number; height: number; data: Float32Array; confidence: MaskConfidence }

/** Where a picture (or a strip of it) sits on the whole frame. Effects use this for absolute positions and sizes. */
export interface FrameWindow { x: number; y: number; fullWidth: number; fullHeight: number }

export type EffectOutcome = { ok: true; image: EffectImage } | { ok: false; reason: string };

export const MAX16 = 65535;
/** Rec. 709 weights on the encoded values, as masks.ts uses for brightness. */
export const LUMA_WEIGHTS = [0.2126, 0.7152, 0.0722] as const;

export const wholeFrame = (image: { width: number; height: number }): FrameWindow =>
  ({ x: 0, y: 0, fullWidth: image.width, fullHeight: image.height });

export const longEdge = (frame: FrameWindow) => Math.max(frame.fullWidth, frame.fullHeight);
/** A size in per cent of the long edge, in pixels of this frame. */
export const pctToPx = (pct: number, frame: FrameWindow) => (pct / 100) * longEdge(frame);

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clamp16 = (v: number) => (v <= 0 ? 0 : v >= MAX16 ? MAX16 : Math.round(v));
export function smoothstep(lo: number, hi: number, x: number): number {
  if (hi <= lo) return x < lo ? 0 : 1;
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

export const copyImage = (image: EffectImage): EffectImage => ({ width: image.width, height: image.height, data: image.data.slice() });

/** One channel (0 R, 1 G, 2 B) as floats 0..65535. */
export function channelPlane(image: EffectImage, c: number): Float32Array {
  const n = image.width * image.height;
  const out = new Float32Array(n);
  const d = image.data;
  for (let i = 0, j = c; i < n; i += 1, j += 3) out[i] = d[j];
  return out;
}

export function writePlane(target: Uint16Array, plane: Float32Array, c: number): void {
  for (let i = 0, j = c; i < plane.length; i += 1, j += 3) target[j] = clamp16(plane[i]);
}

/** Brightness 0..1 of every pixel. */
export const lumaPlane = (image: EffectImage) => lumaFromRgb16(image.data, image.width, 0, image.height);

// ---------------------------------------------------------------------------------------------------------------
// Box and near-Gaussian blurs (edge pixels repeated, so a strip with enough halo rows matches the whole frame).
// ---------------------------------------------------------------------------------------------------------------

function blurRows(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const norm = 1 / (2 * r + 1);
  const last = w - 1;
  for (let y = 0; y < h; y += 1) {
    const off = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += src[off + clamp(k, 0, last)];
    for (let x = 0; x < w; x += 1) {
      dst[off + x] = sum * norm;
      sum += src[off + Math.min(x + r + 1, last)] - src[off + Math.max(x - r, 0)];
    }
  }
}

function blurCols(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const norm = 1 / (2 * r + 1);
  const last = h - 1;
  const sums = new Float64Array(w);
  for (let k = -r; k <= r; k += 1) {
    const off = clamp(k, 0, last) * w;
    for (let x = 0; x < w; x += 1) sums[x] += src[off + x];
  }
  for (let y = 0; y < h; y += 1) {
    const off = y * w;
    const add = Math.min(y + r + 1, last) * w;
    const sub = Math.max(y - r, 0) * w;
    for (let x = 0; x < w; x += 1) {
      dst[off + x] = sums[x] * norm;
      sums[x] += src[add + x] - src[sub + x];
    }
  }
}

/** Separable box blur, radius rx across and ry down (whole pixels). Returns a new plane. */
export function boxBlur(src: Float32Array, w: number, h: number, rx: number, ry = rx): Float32Array {
  const a = new Float32Array(src);
  const tmp = new Float32Array(src.length);
  rx = Math.max(0, Math.round(rx));
  ry = Math.max(0, Math.round(ry));
  if (rx > 0) { blurRows(a, tmp, w, h, rx); a.set(tmp); }
  if (ry > 0) { blurCols(a, tmp, w, h, ry); a.set(tmp); }
  return a;
}

/** Box radius whose three passes approximate a Gaussian of this sigma. */
export const boxRadiusForSigma = (sigma: number) => Math.max(0, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));

/** Three box passes: close to a Gaussian of the given sigma (pixels). */
export function softBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = boxRadiusForSigma(sigma);
  if (r < 1) return new Float32Array(src);
  let out = boxBlur(src, w, h, r);
  out = boxBlur(out, w, h, r);
  return boxBlur(out, w, h, r);
}

/** How far (pixels) softBlur reaches. */
export const softBlurReach = (sigma: number) => 3 * boxRadiusForSigma(sigma);

// ---------------------------------------------------------------------------------------------------------------
// Sampling, line blur.
// ---------------------------------------------------------------------------------------------------------------

/** Bilinear sample, edges repeated. */
export function sampleBilinear(plane: Float32Array, w: number, h: number, x: number, y: number): number {
  x = clamp(x, 0, w - 1);
  y = clamp(y, 0, h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const tx = x - x0, ty = y - y0;
  const r0 = y0 * w, r1 = y1 * w;
  return (plane[r0 + x0] * (1 - tx) + plane[r0 + x1] * tx) * (1 - ty) + (plane[r1 + x0] * (1 - tx) + plane[r1 + x1] * tx) * ty;
}

/** out(p) = (in(p - o) + in(p + o)) / 2 for a constant offset o, bilinear, edges repeated. */
function pairAverage(src: Float32Array, dst: Float32Array, w: number, h: number, ox: number, oy: number): void {
  const fx = Math.floor(ox), fy = Math.floor(oy);
  const tx = ox - fx, ty = oy - fy;
  // Forward sample at p + o; backward at p - o = p + (-o).
  const bx = Math.floor(-ox), by = Math.floor(-oy);
  const btx = -ox - bx, bty = -oy - by;
  const ax0 = new Int32Array(w), ax1 = new Int32Array(w), bx0 = new Int32Array(w), bx1 = new Int32Array(w);
  for (let x = 0; x < w; x += 1) {
    ax0[x] = clamp(x + fx, 0, w - 1); ax1[x] = clamp(x + fx + 1, 0, w - 1);
    bx0[x] = clamp(x + bx, 0, w - 1); bx1[x] = clamp(x + bx + 1, 0, w - 1);
  }
  const a00 = (1 - tx) * (1 - ty) * 0.5, a01 = tx * (1 - ty) * 0.5, a10 = (1 - tx) * ty * 0.5, a11 = tx * ty * 0.5;
  const b00 = (1 - btx) * (1 - bty) * 0.5, b01 = btx * (1 - bty) * 0.5, b10 = (1 - btx) * bty * 0.5, b11 = btx * bty * 0.5;
  for (let y = 0; y < h; y += 1) {
    const ar0 = clamp(y + fy, 0, h - 1) * w, ar1 = clamp(y + fy + 1, 0, h - 1) * w;
    const br0 = clamp(y + by, 0, h - 1) * w, br1 = clamp(y + by + 1, 0, h - 1) * w;
    const off = y * w;
    for (let x = 0; x < w; x += 1) {
      dst[off + x] =
        a00 * src[ar0 + ax0[x]] + a01 * src[ar0 + ax1[x]] + a10 * src[ar1 + ax0[x]] + a11 * src[ar1 + ax1[x]] +
        b00 * src[br0 + bx0[x]] + b01 * src[br0 + bx1[x]] + b10 * src[br1 + bx0[x]] + b11 * src[br1 + bx1[x]];
    }
  }
}

/** Passes needed for a line blur of this length (each pass doubles the number of taps). */
export const linePasses = (length: number) => (length < 1 ? 0 : Math.min(10, Math.ceil(Math.log2(Math.max(2, length)))));

/**
 * Linear (motion) blur along the unit direction (dx, dy), `length` pixels end to end, centred on each pixel. Built from
 * log2(length) pair-averaging passes, which together make an evenly spaced comb of 2^k taps: a box along the line.
 */
export function lineBlur(src: Float32Array, w: number, h: number, dx: number, dy: number, length: number): Float32Array {
  const k = linePasses(length);
  let a = new Float32Array(src);
  if (k === 0) return a;
  let b = new Float32Array(src.length);
  const step = length / (1 << k);
  for (let i = 0; i < k; i += 1) {
    const half = (step * (1 << i)) / 2;
    pairAverage(a, b, w, h, dx * half, dy * half);
    const t = a; a = b; b = t;
  }
  return a;
}

// ---------------------------------------------------------------------------------------------------------------
// Masks.
// ---------------------------------------------------------------------------------------------------------------

/** A subject (or any) InFlight mask drawn at this size, for effects. Uses masks.ts, so strokes and feather apply. */
export function effectMaskFromMask(mask: Mask, width: number, height: number): EffectMask {
  const data = maskAlpha(mask, width, height, fullContext(width, height));
  const confidence: MaskConfidence = mask.kind === 'subject' ? (mask.approximate ? 'low' : mask.confidence) : 'high';
  return { width, height, data, confidence };
}

/** Snap a mask's soft edge to the photo's own edges with the guided filter (radius in pixels). Interior stays 1. */
export function refineMaskEdges(image: EffectImage, mask: EffectMask, radius = 4, epsilon = 1e-3): EffectMask {
  const refined = guidedFilter(lumaPlane(image), mask.data, image.width, image.height, radius, epsilon);
  if (!refined) return mask;
  for (let i = 0; i < refined.length; i += 1) if (mask.data[i] >= 0.999) refined[i] = 1;
  return { ...mask, data: refined };
}

/** Bilinear resize of a mask to width × height (block average when shrinking a lot). */
export function resizeMask(mask: EffectMask, width: number, height: number): EffectMask {
  if (mask.width === width && mask.height === height) return mask;
  let src = mask.data, sw = mask.width, sh = mask.height;
  const step = Math.floor(Math.min(sw / width, sh / height));
  if (step >= 2) {
    const nw = Math.floor(sw / step), nh = Math.floor(sh / step);
    const out = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y += 1) for (let x = 0; x < nw; x += 1) {
      let s = 0;
      for (let j = 0; j < step; j += 1) for (let i = 0; i < step; i += 1) s += src[(y * step + j) * sw + x * step + i];
      out[y * nw + x] = s / (step * step);
    }
    src = out; sw = nw; sh = nh;
  }
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const fy = ((y + 0.5) / height) * sh - 0.5;
    for (let x = 0; x < width; x += 1) data[y * width + x] = sampleBilinear(src, sw, sh, ((x + 0.5) / width) * sw - 0.5, fy);
  }
  return { width, height, data, confidence: mask.confidence };
}

export const maskCoverage = (mask: EffectMask) => { let s = 0; for (const v of mask.data) s += v; return s / Math.max(1, mask.data.length); };

/** Mask-weighted centre, 0..1 of width and height, or null for an empty mask. */
export function maskCentre(mask: EffectMask): { x: number; y: number } | null {
  let s = 0, sx = 0, sy = 0;
  for (let y = 0; y < mask.height; y += 1) for (let x = 0; x < mask.width; x += 1) {
    const v = mask.data[y * mask.width + x];
    if (v > 0) { s += v; sx += v * (x + 0.5); sy += v * (y + 0.5); }
  }
  return s > 0 ? { x: sx / s / mask.width, y: sy / s / mask.height } : null;
}

/** Feather a mask by a soft blur of `sigma` pixels, keeping the solid interior solid (so subject pixels stay untouched). */
export function featherMask(data: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma < 0.5) return new Float32Array(data);
  const out = softBlur(data, w, h, sigma);
  for (let i = 0; i < out.length; i += 1) if (data[i] >= 0.999) out[i] = 1;
  return out;
}

/** Grow the set of pixels where data > threshold by `radius` pixels (square). Returns 1 inside, 0 outside. */
export function dilate(data: Float32Array, w: number, h: number, radius: number, threshold = 0.02): Float32Array {
  const hard = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 1) hard[i] = data[i] > threshold ? 1 : 0;
  if (radius < 1) return hard;
  const grown = boxBlur(hard, w, h, radius);
  for (let i = 0; i < grown.length; i += 1) grown[i] = grown[i] > 1e-6 ? 1 : 0;
  return grown;
}

/** Shift the plane to the right/down by (dx, dy) pixels, bilinear; samples from outside give `outside`. */
export function shiftPlane(src: Float32Array, w: number, h: number, dx: number, dy: number, outside = 0): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) {
    const sy = y - dy;
    for (let x = 0; x < w; x += 1) {
      const sx = x - dx;
      out[y * w + x] = sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1 ? outside : sampleBilinear(src, w, h, sx, sy);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Push-pull fill: classical diffusion of known pixels into a hole (the region behind a subject).
// ---------------------------------------------------------------------------------------------------------------

/**
 * Fill every plane where `known` is below 1 from the surrounding known pixels: average down a pyramid (weighted by
 * `known`), then pull the coarse colour back up into the gaps. Known pixels (weight 1) are returned exactly.
 */
export function pushPullFill(planes: Float32Array[], known: Float32Array, w: number, h: number): Float32Array[] {
  type Level = { w: number; h: number; wt: Float32Array; p: Float32Array[] };
  const levels: Level[] = [{ w, h, wt: new Float32Array(known), p: planes.map((pl) => { const o = new Float32Array(pl.length); for (let i = 0; i < pl.length; i += 1) o[i] = pl[i] * known[i]; return o; }) }];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const f = levels[levels.length - 1];
    const cw = Math.max(1, Math.ceil(f.w / 2)), ch = Math.max(1, Math.ceil(f.h / 2));
    const wt = new Float32Array(cw * ch);
    const p = planes.map(() => new Float32Array(cw * ch));
    const nc = planes.length;
    const sp = new Float64Array(nc);
    for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
      let sw = 0;
      sp.fill(0);
      for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) {
        const fx = 2 * x + i, fy = 2 * y + j;
        if (fx >= f.w || fy >= f.h) continue;
        const k = fy * f.w + fx;
        sw += f.wt[k];
        for (let c = 0; c < nc; c += 1) sp[c] += f.p[c][k];
      }
      const o = y * cw + x;
      const scale = sw > 1 ? 1 / sw : 1;
      wt[o] = sw * scale;
      for (let c = 0; c < nc; c += 1) p[c][o] = sp[c] * scale;
    }
    levels.push({ w: cw, h: ch, wt, p });
  }
  // Coarsest level: colour = premultiplied / weight (or zero for a picture with nothing known).
  let colour = levels[levels.length - 1].p.map((pl, c) => {
    const lv = levels[levels.length - 1];
    const o = new Float32Array(pl.length);
    for (let i = 0; i < pl.length; i += 1) o[i] = lv.wt[i] > 0 ? pl[i] / lv.wt[i] : 0;
    void c; return o;
  });
  for (let l = levels.length - 2; l >= 0; l -= 1) {
    const f = levels[l], coarse = levels[l + 1];
    const next = planes.map(() => new Float32Array(f.w * f.h));
    for (let y = 0; y < f.h; y += 1) {
      const cy = (y + 0.5) / 2 - 0.5;
      for (let x = 0; x < f.w; x += 1) {
        const k = y * f.w + x;
        const wk = Math.min(1, f.wt[k]);
        const cx = (x + 0.5) / 2 - 0.5;
        for (let c = 0; c < planes.length; c += 1) {
          const up = wk >= 1 ? 0 : sampleBilinear(colour[c], coarse.w, coarse.h, cx, cy);
          next[c][k] = f.p[c][k] + (1 - wk) * up;
        }
      }
    }
    colour = next;
  }
  // Known pixels exactly as they were.
  for (let c = 0; c < planes.length; c += 1) for (let i = 0; i < known.length; i += 1) if (known[i] >= 1) colour[c][i] = planes[c][i];
  return colour;
}

/**
 * The background with the subject removed: the subject's area (grown by `grow` pixels so its fringe goes too) is filled
 * from the surrounding background by push-pull diffusion. Blur this, never the original, so no subject colour smears
 * into the background as a halo or ghost.
 */
export function backgroundPlate(image: EffectImage, mask: EffectMask, grow: number): Float32Array[] {
  const { width: w, height: h } = image;
  const hole = dilate(mask.data, w, h, grow);
  const known = new Float32Array(hole.length);
  for (let i = 0; i < hole.length; i += 1) known[i] = 1 - hole[i];
  return pushPullFill([0, 1, 2].map((c) => channelPlane(image, c)), known, w, h);
}

// ---------------------------------------------------------------------------------------------------------------
// Deterministic noise (for film grain): depends only on absolute pixel position and seed, so strips match the frame.
// ---------------------------------------------------------------------------------------------------------------

/** Hash of (x, y, seed) to a number in [0, 1). */
export function hash2(x: number, y: number, seed: number): number {
  let hv = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  hv = Math.imul(hv ^ (hv >>> 15), 0x85ebca6b);
  hv = Math.imul(hv ^ (hv >>> 13), 0xc2b2ae35);
  hv ^= hv >>> 16;
  return (hv >>> 0) / 4294967296;
}

/** Bell-ish noise value in [-1, 1] at a lattice point (sum of two uniforms). */
function latticeNoise(ix: number, iy: number, seed: number): number {
  return hash2(ix, iy, seed) + hash2(ix, iy, seed ^ 0x5bd1e995) - 1;
}

/** Roughly bell-shaped noise in [-1, 1], smoothed over cells of `cell` pixels. */
export function grainNoise(x: number, y: number, seed: number, cell: number): number {
  if (cell <= 1) return latticeNoise(x, y, seed);
  const fx = x / cell, fy = y / cell;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const tx = fx - ix, ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  return (latticeNoise(ix, iy, seed) * (1 - sx) + latticeNoise(ix + 1, iy, seed) * sx) * (1 - sy) +
    (latticeNoise(ix, iy + 1, seed) * (1 - sx) + latticeNoise(ix + 1, iy + 1, seed) * sx) * sy;
}

// ---------------------------------------------------------------------------------------------------------------
// Strips and previews.
// ---------------------------------------------------------------------------------------------------------------

export function sliceRows(image: EffectImage, y0: number, y1: number): EffectImage {
  return { width: image.width, height: y1 - y0, data: image.data.slice(y0 * image.width * 3, y1 * image.width * 3) };
}

export function sliceMask(mask: EffectMask, y0: number, y1: number): EffectMask {
  return { ...mask, height: y1 - y0, data: mask.data.slice(y0 * mask.width, y1 * mask.width) };
}

/**
 * Run a strip-safe effect a band of rows at a time, each with `halo` extra rows above and below, and keep only the
 * band. With a halo at least the effect's reach the result equals the whole-frame run (to rounding).
 */
export function runInStrips(
  image: EffectImage, mask: EffectMask | null, rows: number, halo: number,
  run: (strip: EffectImage, stripMask: EffectMask | null, frame: FrameWindow) => EffectImage,
): EffectImage {
  const { width: w, height: h } = image;
  const out = new Uint16Array(image.data.length);
  for (let y0 = 0; y0 < h; y0 += rows) {
    const y1 = Math.min(h, y0 + rows);
    const a = Math.max(0, y0 - halo), b = Math.min(h, y1 + halo);
    const result = run(sliceRows(image, a, b), mask ? sliceMask(mask, a, b) : null, { x: 0, y: a, fullWidth: w, fullHeight: h });
    out.set(result.data.subarray((y0 - a) * w * 3, (y1 - a) * w * 3), y0 * w * 3);
  }
  return { width: w, height: h, data: out };
}

/** Shrink a picture so its long edge is at most maxEdge (whole-block averages, via master16's shrink). */
export { shrinkRgb16 } from '../master16';
