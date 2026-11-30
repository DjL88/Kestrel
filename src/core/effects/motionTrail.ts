/**
 * Motion trail.
 *
 * (a) One photo: a few fading copies of the subject (cut out by its mask) are laid behind it along the direction of
 *     travel, farthest and faintest first, with the real subject on top.
 * (b) A burst: each frame's subject is composited onto the base frame's background, after a translation-only alignment
 *     of the backgrounds. If the background did not hold still (rotation, parallax, a different scene), the helper says
 *     so with a reason key instead of producing a smeared result.
 */
import {
  type EffectImage, type EffectMask, type FrameWindow, channelPlane as channelPlaneImport, clamp as clampImport, clamp16 as clamp16Import, lumaPlane as lumaPlaneImport, pctToPx as pctToPxImport, sampleBilinear as sampleBilinearImport, wholeFrame as wholeFrameImport,
} from './common';

// Local copies of imported helpers: some module loaders turn every imported name into a getter call, which is
// slow inside per-pixel loops.
const channelPlane = channelPlaneImport, clamp = clampImport, clamp16 = clamp16Import, lumaPlane = lumaPlaneImport, pctToPx = pctToPxImport, sampleBilinear = sampleBilinearImport, wholeFrame = wholeFrameImport;

// --- (a) single photo ----------------------------------------------------------------------------------------

export interface MotionTrailParams {
  /** Direction of travel, degrees (0 is moving right). Copies go behind, the opposite way. */
  angle: number;
  /** Trail length, % of the long edge. */
  length: number;
  /** 0..100: opacity of the nearest copy. */
  strength: number;
  /** Number of copies, 1..8. */
  copies: number;
}

export const MOTION_TRAIL_DEFAULTS: MotionTrailParams = { angle: 0, length: 12, strength: 60, copies: 4 };

/** Opacity of copy k (1 nearest .. copies farthest), 0..1: falls steadily with distance. */
export const trailOpacity = (k: number, params: MotionTrailParams) =>
  clamp(params.strength / 100, 0, 1) * (1 - (k - 1) / Math.max(1, params.copies)) * 0.85 ** (k - 1);

export const motionTrailReach = (params: MotionTrailParams, frame: FrameWindow) => Math.ceil(pctToPx(params.length, frame)) + 2;

export function motionTrail(image: EffectImage, mask: EffectMask, params: MotionTrailParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h } = image;
  const copies = clamp(Math.round(params.copies), 1, 8);
  const rad = (params.angle * Math.PI) / 180;
  const spacing = pctToPx(params.length, frame) / copies;
  const planes = [0, 1, 2].map((c) => channelPlane(image, c));
  const acc = planes.map((p) => new Float32Array(p));
  for (let k = copies; k >= 1; k -= 1) {
    const ox = -Math.cos(rad) * spacing * k, oy = -Math.sin(rad) * spacing * k;
    const op = trailOpacity(k, { ...params, copies });
    if (op <= 0) continue;
    for (let y = 0; y < h; y += 1) {
      const sy = y - oy;
      if (sy < 0 || sy > h - 1) continue;
      for (let x = 0; x < w; x += 1) {
        const sx = x - ox;
        if (sx < 0 || sx > w - 1) continue;
        const a = sampleBilinear(mask.data, w, h, sx, sy) * op;
        if (a <= 0) continue;
        const p = y * w + x;
        for (let c = 0; c < 3; c += 1) acc[c][p] += (sampleBilinear(planes[c], w, h, sx, sy) - acc[c][p]) * a;
      }
    }
  }
  // The real subject on top, exactly as it was where the mask is solid.
  const out = new Uint16Array(image.data.length);
  for (let p = 0; p < w * h; p += 1) {
    const m = mask.data[p];
    for (let c = 0; c < 3; c += 1) out[p * 3 + c] = m >= 1 ? image.data[p * 3 + c] : clamp16(acc[c][p] + (planes[c][p] - acc[c][p]) * m);
  }
  return { width: w, height: h, data: out };
}

// --- (b) burst sequence --------------------------------------------------------------------------------------

/** Translation of a frame against the base: frame(x + dx, y + dy) shows what base(x, y) shows. */
export interface Translation { dx: number; dy: number }

export interface AlignmentResult extends Translation {
  /** Mean absolute background difference after alignment, as a share of the background's own variation. */
  residual: number;
  steady: boolean;
  /** Reason key when not steady. */
  reason?: 'effects.burst.backgroundNotSteady' | 'effects.burst.sizeMismatch';
}

/** Above this residual the backgrounds don't match well enough after a shift. */
export const STEADY_RESIDUAL = 0.35;
/** Quadrants that disagree by more than this (pixels at analysis size) mean rotation or parallax, not a shift. */
export const STEADY_SPREAD = 1.5;
const ANALYSIS_EDGE = 512;

interface Plane { w: number; h: number; v: Float32Array; wt: Float32Array }

function shrinkPlane(p: Plane): Plane {
  const w = Math.max(1, p.w >> 1), h = Math.max(1, p.h >> 1);
  const v = new Float32Array(w * h), wt = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let s = 0, sw = 0;
    for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) {
      const k = (2 * y + j) * p.w + 2 * x + i;
      s += p.v[k] * p.wt[k]; sw += p.wt[k];
    }
    v[y * w + x] = sw > 0 ? s / sw : 0;
    wt[y * w + x] = sw / 4;
  }
  return { w, h, v, wt };
}

/** Brightness at analysis size (block averages), with background weights (1 - subject). */
function analysisPlane(image: EffectImage, mask: EffectMask | null | undefined, step: number): Plane {
  const luma = lumaPlane(image);
  const w = Math.max(1, Math.floor(image.width / step)), h = Math.max(1, Math.floor(image.height / step));
  const v = new Float32Array(w * h), wt = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let s = 0, sw = 0;
    for (let j = 0; j < step; j += 1) for (let i = 0; i < step; i += 1) {
      const k = (y * step + j) * image.width + x * step + i;
      const b = mask ? 1 - mask.data[k] : 1;
      s += luma[k] * b; sw += b;
    }
    v[y * w + x] = sw > 0 ? s / sw : 0;
    wt[y * w + x] = sw / (step * step) > 0.9 ? 1 : 0; // only clean background blocks count
  }
  return { w, h, v, wt };
}

/** Weighted mean absolute difference of a against b shifted by (dx, dy) whole pixels, inside a window. */
function cost(a: Plane, b: Plane, dx: number, dy: number, win = { x0: 0, y0: 0, x1: a.w, y1: a.h }): number {
  let s = 0, sw = 0;
  for (let y = win.y0; y < win.y1; y += 1) {
    const by = y + dy;
    if (by < 0 || by >= b.h) continue;
    for (let x = win.x0; x < win.x1; x += 1) {
      const bx = x + dx;
      if (bx < 0 || bx >= b.w) continue;
      const wv = a.wt[y * a.w + x] * b.wt[by * b.w + bx];
      if (wv <= 0) continue;
      s += wv * Math.abs(a.v[y * a.w + x] - b.v[by * b.w + bx]); sw += wv;
    }
  }
  return sw > 0.1 * (win.x1 - win.x0) * (win.y1 - win.y0) ? s / sw : Infinity;
}

function search(a: Plane, b: Plane, cx: number, cy: number, r: number, win?: { x0: number; y0: number; x1: number; y1: number }) {
  let best = { dx: cx, dy: cy, c: Infinity };
  for (let dy = cy - r; dy <= cy + r; dy += 1) for (let dx = cx - r; dx <= cx + r; dx += 1) {
    const c = cost(a, b, dx, dy, win);
    if (c < best.c) best = { dx, dy, c };
  }
  return best;
}

/** Sub-pixel refinement by a parabola through the costs either side. */
function refine(a: Plane, b: Plane, best: { dx: number; dy: number; c: number }): { dx: number; dy: number } {
  const para = (m: number, c0: number, p: number) => { const d = m - 2 * c0 + p; return Number.isFinite(d) && d > 1e-9 ? clamp((m - p) / (2 * d), -0.5, 0.5) : 0; };
  return {
    dx: best.dx + para(cost(a, b, best.dx - 1, best.dy), best.c, cost(a, b, best.dx + 1, best.dy)),
    dy: best.dy + para(cost(a, b, best.dx, best.dy - 1), best.c, cost(a, b, best.dx, best.dy + 1)),
  };
}

/**
 * Estimate how far `frame`'s background is shifted against `base`'s (translation only), by coarse-to-fine block
 * matching of brightness with each frame's subject left out. Then check it: the aligned backgrounds must match closely
 * and each quarter of the frame must agree on the shift; otherwise `steady` is false with a reason key.
 */
export function estimateTranslation(
  base: EffectImage, frame: EffectImage,
  opts: { baseMask?: EffectMask | null; frameMask?: EffectMask | null; maxShift?: number } = {},
): AlignmentResult {
  if (base.width !== frame.width || base.height !== frame.height) return { dx: 0, dy: 0, residual: Infinity, steady: false, reason: 'effects.burst.sizeMismatch' };
  const step = Math.max(1, Math.ceil(Math.max(base.width, base.height) / ANALYSIS_EDGE));
  const pyrA = [analysisPlane(base, opts.baseMask, step)], pyrB = [analysisPlane(frame, opts.frameMask, step)];
  while (Math.max(pyrA[pyrA.length - 1].w, pyrA[pyrA.length - 1].h) > 64) { pyrA.push(shrinkPlane(pyrA[pyrA.length - 1])); pyrB.push(shrinkPlane(pyrB[pyrB.length - 1])); }
  const top = pyrA.length - 1;
  const maxShift = opts.maxShift ?? 0.15;
  let best = search(pyrA[top], pyrB[top], 0, 0, Math.max(2, Math.ceil(maxShift * Math.max(pyrA[top].w, pyrA[top].h))));
  for (let l = top - 1; l >= 0; l -= 1) best = search(pyrA[l], pyrB[l], best.dx * 2, best.dy * 2, 2);
  const a = pyrA[0], b = pyrB[0];
  const fine = refine(a, b, best);
  // How much the background varies by itself, to judge the residual against.
  let mean = 0, sw = 0;
  for (let i = 0; i < a.v.length; i += 1) { mean += a.v[i] * a.wt[i]; sw += a.wt[i]; }
  mean /= Math.max(1e-9, sw);
  let spread = 0;
  for (let i = 0; i < a.v.length; i += 1) spread += Math.abs(a.v[i] - mean) * a.wt[i];
  spread /= Math.max(1e-9, sw);
  const residual = best.c / Math.max(1e-4, spread);
  // Every quarter must agree on the shift.
  let worst = 0;
  for (const [qx, qy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const win = { x0: (qx * a.w) >> 1, y0: (qy * a.h) >> 1, x1: ((qx + 1) * a.w) >> 1, y1: ((qy + 1) * a.h) >> 1 };
    const q = search(a, b, best.dx, best.dy, 4, win);
    if (Number.isFinite(q.c)) worst = Math.max(worst, Math.hypot(q.dx - best.dx, q.dy - best.dy));
  }
  const steady = Number.isFinite(residual) && residual <= STEADY_RESIDUAL && worst <= STEADY_SPREAD;
  return { dx: fine.dx * step, dy: fine.dy * step, residual, steady, ...(steady ? {} : { reason: 'effects.burst.backgroundNotSteady' as const }) };
}

export interface BurstParams {
  /** 0..100: opacity of the frame nearest the base; farther frames fade by `fade`. */
  strength: number;
  /** 0..100: how much each step further from the base fades (0 none). */
  fade: number;
}
export const BURST_DEFAULTS: BurstParams = { strength: 100, fade: 25 };

/**
 * Composite every frame's subject onto the base frame's background (pure: alignment is an input). `shifts[i]` is
 * frame i against the base; the base's own subject stays on top, untouched where its mask is solid.
 */
export function compositeBurst(
  frames: readonly EffectImage[], masks: readonly EffectMask[], shifts: readonly Translation[], baseIndex: number,
  params: BurstParams = BURST_DEFAULTS,
): EffectImage {
  const base = frames[baseIndex];
  const { width: w, height: h } = base;
  const acc = [0, 1, 2].map((c) => channelPlane(base, c));
  // Farthest from the base first, so nearer subjects sit on top.
  const order = frames.map((_, i) => i).filter((i) => i !== baseIndex).sort((p, q) => Math.abs(q - baseIndex) - Math.abs(p - baseIndex));
  for (const i of order) {
    const frame = frames[i], mask = masks[i], s = shifts[i];
    const op = clamp(params.strength / 100, 0, 1) * (1 - clamp(params.fade / 100, 0, 1)) ** (Math.abs(i - baseIndex) - 1);
    const planes = [0, 1, 2].map((c) => channelPlane(frame, c));
    for (let y = 0; y < h; y += 1) {
      const sy = y + s.dy;
      if (sy < 0 || sy > h - 1) continue;
      for (let x = 0; x < w; x += 1) {
        const sx = x + s.dx;
        if (sx < 0 || sx > w - 1) continue;
        const a = sampleBilinear(mask.data, w, h, sx, sy) * op;
        if (a <= 0) continue;
        const p = y * w + x;
        for (let c = 0; c < 3; c += 1) acc[c][p] += (sampleBilinear(planes[c], w, h, sx, sy) - acc[c][p]) * a;
      }
    }
  }
  const baseMask = masks[baseIndex];
  const out = new Uint16Array(base.data.length);
  for (let p = 0; p < w * h; p += 1) {
    const m = baseMask.data[p];
    for (let c = 0; c < 3; c += 1) out[p * 3 + c] = m >= 1 ? base.data[p * 3 + c] : clamp16(acc[c][p] + (base.data[p * 3 + c] - acc[c][p]) * m);
  }
  return { width: w, height: h, data: out };
}

/**
 * Align every frame to the base, refuse if any background was not steady, otherwise composite. The UI shows the
 * reason key ("background not steady enough") rather than a bad picture.
 */
export function burstTrail(
  frames: readonly EffectImage[], masks: readonly EffectMask[], baseIndex: number, params: BurstParams = BURST_DEFAULTS,
): { ok: true; image: EffectImage; shifts: Translation[] } | { ok: false; reason: string; frame?: number } {
  if (frames.length < 2 || masks.length !== frames.length || baseIndex < 0 || baseIndex >= frames.length) return { ok: false, reason: 'effects.burst.needsFrames' };
  const shifts: Translation[] = [];
  for (let i = 0; i < frames.length; i += 1) {
    if (i === baseIndex) { shifts.push({ dx: 0, dy: 0 }); continue; }
    const r = estimateTranslation(frames[baseIndex], frames[i], { baseMask: masks[baseIndex], frameMask: masks[i] });
    if (!r.steady) return { ok: false, reason: r.reason ?? 'effects.burst.backgroundNotSteady', frame: i };
    shifts.push({ dx: r.dx, dy: r.dy });
  }
  return { ok: true, image: compositeBurst(frames, masks, shifts, baseIndex, params), shifts };
}
