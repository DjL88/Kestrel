import { hasDenoiseZones, strengthAt, zoneStrengths, type DenoiseZones } from './denoiseZones';

/**
 * InFlight's own camera-aware denoise ("TrueDetail conventional"). No learned weights, no network, no outside model.
 *
 * Pipeline, in linear light and before any sharpening or tone:
 *  1. Noise model: variance = a * signal + b (shot + read noise), fitted blindly from the image's own flat blocks
 *     (`estimateNoiseModel`), with an ISO-based prior only as the fallback (`noiseModelFromIso`).
 *  2. Generalised Anscombe variance-stabilising transform, so noise has unit variance whatever the brightness: shadows,
 *     where a RAW is noisiest, are judged by the same yardstick as the sky.
 *  3. Orthonormal luminance / colour split. Luminance gets patch-based non-local means (Buades 2005, free to use) with a
 *     3 x 3 patch; colour gets a wider search at half resolution, guided by luminance structure, then joint-bilateral
 *     upsampling so colour never bleeds across a luminance edge.
 *  4. Structure protection: residuals well above the noise floor are real detail and are put back (soft threshold).
 *  5. Inverse transform, 8-bit sRGB.
 *
 * Strength is 0 to 1 (the `denoiseLuminance / 2` scale). `zones` (denoiseZones.ts) add strength by tonal zone exactly as
 * the existing luminance denoise does. `guardedOwnDenoise` backs the strength off when full-resolution detail suffers.
 * Pure and deterministic; the input is never modified.
 */
export interface NoiseModel { a: number; b: number }
export interface SensorProfile { fullWellAtBase: number; readNoise: number }
/** A generic full-frame prior, only used when the image alone cannot give a reading. Replace per camera when measured. */
export const GENERIC_SENSOR: SensorProfile = { fullWellAtBase: 50_000, readNoise: 3 };

export function noiseModelFromIso(iso: number, profile: SensorProfile = GENERIC_SENSOR): NoiseModel {
  const peak = profile.fullWellAtBase * 100 / Math.max(50, iso);
  const read = profile.readNoise * (1 + 0.12 * Math.log2(Math.max(100, iso) / 100));
  return { a: 1 / peak, b: (read / peak) ** 2 };
}

/** Extra strength as a share of the chosen one: more at high ISO and after an exposure lift (noise rises with both). 1 to 2. */
export function denoiseBudget(iso: number | undefined, liftEv = 0): number {
  const isoStops = iso && iso > 800 ? Math.log2(iso / 800) : 0;
  return Math.min(2, 1 + 0.12 * isoStops + 0.3 * Math.max(0, Math.min(4, liftEv)));
}

const SRGB_TO_LINEAR = (() => {
  const t = new Float32Array(256);
  for (let v = 0; v < 256; v++) { const c = v / 255; t[v] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  return t;
})();
const encode8 = (v: number) => { const c = v <= 0 ? 0 : v >= 1 ? 1 : v; return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055); };

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = Float64Array.from(values).sort();
  return s[s.length >> 1];
}

/**
 * Fits variance = a * v + b to the picture's flat 8 x 8 blocks (green channel, linear light). Per block the noise is read
 * from differences between neighbouring pixels (robust to texture); blocks are binned by brightness and each bin keeps its
 * quietest fifth, so feathers and fur do not pass as noise. Returns null when too few brightness bins can be read.
 */
export function estimateNoiseModel(rgba: Uint8ClampedArray, width: number, height: number): NoiseModel | null {
  const B = 8, BINS = 10, lo = 0.004, span = Math.log2(1 / lo);
  const bins: { mean: number; variance: number }[][] = Array.from({ length: BINS }, () => []);
  const d: number[] = [];
  for (let by = 0; by + B <= height; by += B) for (let bx = 0; bx + B <= width; bx += B) {
    let sum = 0, clipped = 0; d.length = 0;
    for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) {
      const i = ((by + y) * width + bx + x) * 4 + 1, v = rgba[i];
      if (v === 0 || v === 255) clipped++;
      const lin = SRGB_TO_LINEAR[v]; sum += lin;
      if (x + LAG < B) d.push(lin - SRGB_TO_LINEAR[rgba[i + 4 * LAG]]);
      if (y + LAG < B) d.push(lin - SRGB_TO_LINEAR[rgba[i + width * 4 * LAG]]);
    }
    if (clipped > B * B / 8) continue;
    const m = sum / (B * B);
    if (m < lo) continue;
    const centre = median(d), mad = median(d.map(v => Math.abs(v - centre)));
    if (mad === 0) continue;
    const sd = 1.4826 * mad / Math.SQRT2;
    bins[Math.min(BINS - 1, Math.floor(Math.log2(m / lo) / span * BINS))].push({ mean: m, variance: sd * sd });
  }
  const pts: { x: number; y: number }[] = [];
  for (const bin of bins) {
    if (bin.length < 6) continue;
    bin.sort((p, q) => p.variance - q.variance);
    const quiet = bin.slice(0, Math.max(3, Math.floor(bin.length * 0.2)));
    pts.push({ x: quiet.reduce((s, p) => s + p.mean, 0) / quiet.length, y: median(quiet.map(p => p.variance)) });
  }
  if (pts.length < 3) return null;
  // Texture only ever ADDS variance, so fit a line, drop the points well above it, and fit again.
  let use = pts, a = 0, b = 0;
  for (let round = 0; round < 6; round++) {
    ({ a, b } = fitLine(use));
    const kept = use.filter(p => p.y <= 1.3 * (a * p.x + b) + 1e-9);
    if (kept.length === use.length || kept.length < 3) break;
    use = kept;
  }
  return { a: Math.max(a, 1e-6), b };
}

/** Neighbour differences are taken this many pixels apart: a bilinear demosaic correlates noise over about two pixels, so one-pixel steps under-read it. */
const LAG = 3;

/** Weighted by 1/x so the many dark bins and the few bright bins both count. Never returns a negative term. */
function fitLine(pts: { x: number; y: number }[]): NoiseModel {
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of pts) { const w = 1 / (p.x + 0.02); sw += w; sx += w * p.x; sy += w * p.y; sxx += w * p.x * p.x; sxy += w * p.x * p.y; }
  const den = sw * sxx - sx * sx;
  let a = den > 0 ? (sw * sxy - sx * sy) / den : 0, b = den > 0 ? (sy - a * sx) / sw : 0;
  if (b < 0) { b = 0; a = sxy / sxx; }
  if (!(a > 0)) { a = 1e-6; b = Math.max(0, sy / sw); }
  return { a, b };
}

const gat = (v: number, m: NoiseModel) => 2 * Math.sqrt(Math.max(0, v / m.a + 0.375 + m.b / (m.a * m.a)));
/** Asymptotically unbiased inverse (Makitalo and Foi) for a denoised stabilised value. */
function gatInverse(d: number, m: NoiseModel): number {
  const D = Math.max(d, 1e-3), z = D * D / 4 + 0.25 * Math.sqrt(1.5) / D - 1.375 / (D * D) + 0.625 * Math.sqrt(1.5) / (D * D * D) - 0.125 - m.b / (m.a * m.a);
  return Math.max(0, m.a * z);
}

/** Robust noise sd of a plane from neighbour differences: the median over 8 x 8 blocks' own readings, quietest third. */
function planeSigma(p: Float32Array, w: number, h: number): number {
  const reads: number[] = [], d: number[] = [];
  for (let by = 0; by + 8 <= h; by += 8) for (let bx = 0; bx + 8 <= w; bx += 8) {
    d.length = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = (by + y) * w + bx + x;
      if (x + LAG < 8) d.push(p[i] - p[i + LAG]);
      if (y + LAG < 8) d.push(p[i] - p[i + LAG * w]);
    }
    const c = median(d);
    reads.push(1.4826 * median(d.map(v => Math.abs(v - c))) / Math.SQRT2);
  }
  reads.sort((a, b) => a - b);
  return Math.max(1e-3, reads.length ? reads[Math.floor(reads.length / 3)] : 1);
}

/** Replicate-padded copy. */
function pad(p: Float32Array, w: number, h: number, n: number): Float32Array {
  const W = w + 2 * n, out = new Float32Array(W * (h + 2 * n));
  for (let y = 0; y < h + 2 * n; y++) {
    const sy = Math.min(h - 1, Math.max(0, y - n));
    for (let x = 0; x < W; x++) out[y * W + x] = p[sy * w + Math.min(w - 1, Math.max(0, x - n))];
  }
  return out;
}

/**
 * Patch-based weighted average over a square search window. `planes` are the guide planes (each with its own sd) the
 * patch distance is read from; the same weights then average every plane in `apply`. `tau` is per pixel (the strength).
 */
function nonLocal(guides: { plane: Float32Array; sigma: number }[], apply: Float32Array[], w: number, h: number, R: number, tau: Float32Array): Float32Array[] {
  const n = R + 1, W = w + 2 * n;
  const gp = guides.map(g => pad(g.plane, w, h, n)), ap = apply.map(a => pad(a, w, h, n));
  const inv = guides.map(g => 1 / (g.sigma * g.sigma * guides.length));
  const ww = w + 2, hh = h + 2;
  const d2 = new Float32Array(ww * hh), hs = new Float32Array(w * hh);
  const num = apply.map(a => Float32Array.from(a)), den = new Float32Array(w * h).fill(1);
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    if (!dx && !dy) continue;
    d2.fill(0);
    for (let g = 0; g < gp.length; g++) {
      const P = gp[g], k = inv[g];
      for (let y = 0; y < hh; y++) {
        const row = (y + n - 1) * W + n - 1, o = row + dy * W + dx;
        for (let x = 0; x < ww; x++) { const df = P[row + x] - P[o + x]; d2[y * ww + x] += df * df * k; }
      }
    }
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) { const i = y * ww + x; hs[y * w + x] = d2[i] + d2[i + 1] + d2[i + 2]; }
    for (let y = 0; y < h; y++) {
      const row = (y + n) * W + n;
      for (let x = 0; x < w; x++) {
        const dm = (hs[y * w + x] + hs[(y + 1) * w + x] + hs[(y + 2) * w + x]) / 9;
        // Noise alone gives a mean of 2 (in sd squared); only the excess counts as a difference.
        const excess = dm - 2;
        if (excess > 24 * tau[y * w + x] + 0.5) continue;
        const wgt = excess <= 0 ? 1 : Math.exp(-excess / tau[y * w + x]);
        const p = y * w + x;
        den[p] += wgt;
        for (let a = 0; a < ap.length; a++) num[a][p] += wgt * ap[a][row + (dy) * W + x + dx];
      }
    }
  }
  return num.map(plane => { for (let p = 0; p < plane.length; p++) plane[p] /= den[p]; return plane; });
}

export interface OwnDenoiseOptions {
  /** 0 to 1; the `denoiseLuminance / 2` scale. */
  strength: number;
  /** Colour strength as a share of `strength`. Default 1.4: colour noise is the least detailed thing in a photo. */
  chromaShare?: number;
  zones?: DenoiseZones;
  /** ISO from EXIF, used only if the image cannot be read for its noise. */
  iso?: number;
  /** Put back residuals this far above the noise floor (0 = none, default 1). */
  detailRestore?: number;
  /** A noise model from elsewhere (e.g. a per-camera profile); skips the blind reading. */
  model?: NoiseModel;
}

export interface OwnDenoiseResult { pixels: Uint8ClampedArray; model: NoiseModel | null; strength: number; note: string | null }

const smoothstep = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

export function ownDenoise(rgba: Uint8ClampedArray, width: number, height: number, options: OwnDenoiseOptions): OwnDenoiseResult {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 16 || height < 16 || width * height > 80_000_000 || rgba.length !== width * height * 4) throw new RangeError('Invalid denoise input.');
  const s = options.strength;
  if (!Number.isFinite(s) || s < 0 || s > 1) throw new RangeError('Strength must be 0 to 1.');
  const zoned = hasDenoiseZones(options.zones);
  if (!s && !zoned) return { pixels: new Uint8ClampedArray(rgba), model: null, strength: 0, note: null };
  const model = options.model ?? estimateNoiseModel(rgba, width, height) ?? (options.iso ? noiseModelFromIso(options.iso) : null);
  if (!model) return { pixels: new Uint8ClampedArray(rgba), model: null, strength: 0, note: 'The noise could not be read, so nothing was changed.' };
  const n = width * height;
  // Stabilise every channel, then split into orthonormal luminance and two colour axes (each has unit noise if the channels do).
  const Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n), bright = new Float32Array(n);
  const sq3 = Math.sqrt(3), sq2 = Math.SQRT2, sq6 = Math.sqrt(6);
  for (let p = 0; p < n; p++) {
    const r = gat(SRGB_TO_LINEAR[rgba[p * 4]], model), g = gat(SRGB_TO_LINEAR[rgba[p * 4 + 1]], model), b = gat(SRGB_TO_LINEAR[rgba[p * 4 + 2]], model);
    Y[p] = (r + g + b) / sq3; U[p] = (r - b) / sq2; V[p] = (r + b - 2 * g) / sq6;
    bright[p] = (0.2126 * rgba[p * 4] + 0.7152 * rgba[p * 4 + 1] + 0.0722 * rgba[p * 4 + 2]) / 255;
  }
  const sigY = planeSigma(Y, width, height), sigU = planeSigma(U, width, height), sigV = planeSigma(V, width, height);
  // Local strength: global plus tonal zones, as the existing grain denoise does (0 to 2 scale halved).
  const zoneRaw = zoned ? zoneStrengths(options.zones) : [], scratch = new Float32Array(5);
  const local = new Float32Array(n), localChroma = new Float32Array(n);
  const share = options.chromaShare ?? 1.4;
  for (let p = 0; p < n; p++) {
    const sp = zoned ? strengthAt(s * 2, zoneRaw, bright[p], scratch) / 2 : s;
    local[p] = 0.12 + 2.2 * sp * sp + 1.2 * sp;
    localChroma[p] = 0.05 + 6 * Math.min(1, sp * share) ** 1.5;
  }
  // Luminance.
  const [Yd] = nonLocal([{ plane: Y, sigma: sigY }], [Y], width, height, 3, local);
  const restore = options.detailRestore ?? 1;
  if (restore > 0) for (let p = 0; p < n; p++) {
    const residual = Y[p] - Yd[p];
    Yd[p] += residual * restore * smoothstep((Math.abs(residual) / sigY - 2.2) / 2);
  }
  // Colour: the same weighted averaging with a wider search, guided by luminance and colour together so it never
  // averages across an edge in either. (An earlier half-resolution version added error in flat areas and was dropped.)
  const [U2, V2] = nonLocal([{ plane: Yd, sigma: sigY }, { plane: U, sigma: sigU }, { plane: V, sigma: sigV }], [U, V], width, height, 4, localChroma);
  // Back to RGB and to 8 bits.
  const out = new Uint8ClampedArray(rgba.length);
  for (let p = 0; p < n; p++) {
    const y = Yd[p], u = U2[p], v = V2[p];
    const r = y / sq3 + u / sq2 + v / sq6, g = y / sq3 - 2 * v / sq6, b = y / sq3 - u / sq2 + v / sq6;
    out[p * 4] = Math.round(encode8(gatInverse(r, model))); out[p * 4 + 1] = Math.round(encode8(gatInverse(g, model))); out[p * 4 + 2] = Math.round(encode8(gatInverse(b, model)));
    out[p * 4 + 3] = rgba[p * 4 + 3];
  }
  return { pixels: out, model, strength: s, note: null };
}

/** Built-in quality guard: the share of real structure that must survive overall, and in the worst well-structured 32 px block. */
export const GUARD_MIN_DETAIL = 0.9, GUARD_MIN_WORST_BLOCK = 0.4;
const GUARD_STEPS = [1, 0.75, 0.55, 0.35, 0.2, 0.12, 0.06] as const;

/**
 * Full-resolution detail kept, judged where noise is uniform. Both pictures go through the same variance-stabilising
 * transform (green channel), so one noise sd serves the whole frame; a step only counts as structure above 4.5 noise
 * deviations, so noise that was removed is not mistaken for detail that was lost. Same idea as the regional guardian's
 * measure (`scoreRegion`), which assumes one noise level for the whole picture and so misreads dark-and-bright frames.
 */
export function detailKeptStabilised(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number, model: NoiseModel): { ratio: number; worstBlock: number; blocks: number } {
  const a = new Float32Array(width * height), c = new Float32Array(width * height);
  for (let p = 0; p < a.length; p++) { a[p] = gat(SRGB_TO_LINEAR[before[p * 4 + 1]], model); c[p] = gat(SRGB_TO_LINEAR[after[p * 4 + 1]], model); }
  const floor = 4.5 * planeSigma(a, width, height), block = 32;
  let baseline = 0, kept = 0, worst = 1, blocks = 0;
  for (let by = 0; by < height; by += block) for (let bx = 0; bx < width; bx += block) {
    let old = 0, keep = 0, edges = 0;
    for (let y = by; y < Math.min(height, by + block); y++) for (let x = bx; x < Math.min(width, bx + block); x++) {
      const p = y * width + x;
      for (const d of [1, 3]) for (const q of [x + d < width ? p + d : -1, y + d < height ? p + d * width : -1]) {
        if (q < 0) continue;
        const step = Math.abs(a[p] - a[q]);
        if (step < floor) continue;
        old += step; keep += Math.min(step, Math.abs(c[p] - c[q])); edges++;
      }
    }
    if (edges < 24) continue;
    baseline += old; kept += keep; blocks++;
    worst = Math.min(worst, keep / old);
  }
  return { ratio: baseline ? kept / baseline : 1, worstBlock: worst, blocks };
}

/**
 * Runs `ownDenoise`, compares full-resolution detail before and after (`detailKeptStabilised`) and backs the strength off
 * until detail is kept. If no strength keeps it, the original comes back untouched and the note says so.
 */
export function guardedOwnDenoise(rgba: Uint8ClampedArray, width: number, height: number, options: OwnDenoiseOptions): OwnDenoiseResult & { guarded: boolean } {
  for (const factor of GUARD_STEPS) {
    const result = ownDenoise(rgba, width, height, { ...options, strength: options.strength * factor, zones: factor === 1 ? options.zones : scaleZones(options.zones, factor) });
    if (!result.model) return { ...result, guarded: false };
    const score = detailKeptStabilised(rgba, result.pixels, width, height, result.model);
    if (score.ratio >= GUARD_MIN_DETAIL && score.worstBlock >= GUARD_MIN_WORST_BLOCK) return { ...result, guarded: factor < 1, note: factor < 1 ? 'Strength was reduced to keep fine detail.' : result.note };
  }
  return { pixels: new Uint8ClampedArray(rgba), model: null, strength: 0, note: 'Fine detail would have been lost at every strength, so nothing was changed.', guarded: true };
}

function scaleZones(zones: DenoiseZones | undefined, factor: number): DenoiseZones | undefined {
  if (!zones) return zones;
  return Object.fromEntries(Object.entries(zones).map(([k, v]) => [k, (v as number) * factor]));
}
