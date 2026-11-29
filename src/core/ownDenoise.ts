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

export const SRGB_TO_LINEAR = (() => {
  const t = new Float32Array(256);
  for (let v = 0; v < 256; v++) { const c = v / 255; t[v] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  return t;
})();
export const encode8 = (v: number) => { const c = v <= 0 ? 0 : v >= 1 ? 1 : v; return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055); };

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
  return estimateNoiseModelFrom((x, y) => SRGB_TO_LINEAR[rgba[(y * width + x) * 4 + 1]], (x, y) => { const v = rgba[(y * width + x) * 4 + 1]; return v === 0 || v === 255; }, width, height);
}

/**
 * Median block variance of the quietest `share` of 8 x 8 blocks of pure noise, as a share of the true variance (lag 3, MAD reading,
 * Monte Carlo over 20,000 Gaussian blocks; the unit test reruns it). Without this the blind reading sat 20 to 25 % low in sd on real frames
 * and 16 to 29 % low on synthetic noise.
 */
const QUIETEST_READS: [number, number][] = [[0, 0.5], [0.05, 0.55], [0.1, 0.594], [0.2, 0.671], [0.3, 0.73], [0.5, 0.82], [1, 1.014]];
export function quietestReadsLow(share: number): number {
  const s = Math.min(1, Math.max(0, share));
  for (let i = 1; i < QUIETEST_READS.length; i++) if (s <= QUIETEST_READS[i][0]) { const [x0, y0] = QUIETEST_READS[i - 1], [x1, y1] = QUIETEST_READS[i]; return y0 + (y1 - y0) * (s - x0) / (x1 - x0); }
  return 1;
}

/** About this many pixels' worth of blocks are read for the noise model; larger frames are sampled on a grid. */
const NOISE_READ_PIXELS = 6_000_000;

/** The same reading from any source: `green(x, y)` is linear light, `clipped(x, y)` marks black or white clipped samples. */
export function estimateNoiseModelFrom(green: (x: number, y: number) => number, clipped: (x: number, y: number) => boolean, width: number, height: number): NoiseModel | null {
  const B = 8, BINS = 10, lo = 0.004, span = Math.log2(1 / lo);
  const bins: { mean: number; variance: number }[][] = Array.from({ length: BINS }, () => []);
  const d: number[] = [];
  const tile = new Float32Array(B * B);
  // A big frame has far more blocks than the fit needs: read every k-th block each way so the reading stays about a quarter second at 45 MP.
  const skip = Math.max(1, Math.ceil(Math.sqrt(width * height / NOISE_READ_PIXELS)));
  for (let by = 0; by + B <= height; by += B * skip) for (let bx = 0; bx + B <= width; bx += B * skip) {
    let sum = 0, clips = 0; d.length = 0;
    for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) {
      if (clipped(bx + x, by + y)) clips++;
      const lin = green(bx + x, by + y); tile[y * B + x] = lin; sum += lin;
    }
    for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) {
      if (x + LAG < B) d.push(tile[y * B + x] - tile[y * B + x + LAG]);
      if (y + LAG < B) d.push(tile[y * B + x] - tile[(y + LAG) * B + x]);
    }
    if (clips > B * B / 8) continue;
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
    // Taking the quietest blocks keeps texture out of the reading but reads low even on pure noise; undo that by the amount it reads low.
    pts.push({ x: quiet.reduce((s, p) => s + p.mean, 0) / quiet.length, y: median(quiet.map(p => p.variance)) / quietestReadsLow(quiet.length / bin.length) });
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

export const gat = (v: number, m: NoiseModel) => 2 * Math.sqrt(Math.max(0, v / m.a + 0.375 + m.b / (m.a * m.a)));
/** Asymptotically unbiased inverse (Makitalo and Foi) for a denoised stabilised value. */
function gatInverse(d: number, m: NoiseModel): number {
  const D = Math.max(d, 1e-3), z = D * D / 4 + 0.25 * Math.sqrt(1.5) / D - 1.375 / (D * D) + 0.625 * Math.sqrt(1.5) / (D * D * D) - 0.125 - m.b / (m.a * m.a);
  return Math.max(0, m.a * z);
}

/** Robust noise sd of a plane from neighbour differences: the median over 8 x 8 blocks' own readings, quietest third. */
export function planeSigma(p: Float32Array, w: number, h: number): number {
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

/** exp(-t) for t in [0, 40] by linear interpolation on a 1/64 grid (relative error under 4e-5): the weight function without a Math.exp per pixel per offset. */
const EXP_STEP = 64, EXP_MAX = 40;
const EXP_TABLE = (() => { const t = new Float32Array(EXP_MAX * EXP_STEP + 2); for (let i = 0; i < t.length; i++) t[i] = Math.exp(-i / EXP_STEP); return t; })();

/**
 * Patch-based weighted average over a square search window. `planes` are the guide planes (each with its own sd) the
 * patch distance is read from; the same weights then average every plane in `apply`. `tau` is per pixel (the strength).
 * The patch distance is built row by row from three small rolling rows, so the working set stays in cache whatever the tile size.
 */
function nonLocal(guides: { plane: Float32Array; sigma: number }[], apply: Float32Array[], w: number, h: number, R: number, tau: Float32Array, sparseFrom = R + 1): Float32Array[] {
  const n = R + 1, W = w + 2 * n;
  const gp = guides.map(g => pad(g.plane, w, h, n)), ap = apply.map(a => pad(a, w, h, n));
  const inv = guides.map(g => 1 / (g.sigma * g.sigma * guides.length));
  const ww = w + 2, hh = h + 2, G = gp.length, A = ap.length;
  const ring = [new Float32Array(w), new Float32Array(w), new Float32Array(w)], drow = new Float32Array(ww);
  const num = apply.map(a => Float32Array.from(a)), den = new Float32Array(w * h).fill(1);
  const invTau = new Float32Array(w * h), cut = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) { invTau[p] = 1 / tau[p]; cut[p] = 24 * tau[p] + 0.5; }
  const P0 = gp[0], k0 = inv[0], A0 = ap[0], A1 = ap[1], N0 = num[0], N1 = num[1];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    if (!dx && !dy) continue;
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= sparseFrom && ((dx + dy) & 1)) continue;   // far out, every other offset (a checkerboard): the average loses little and the search costs a third less
    const shift = dy * W + dx;
    for (let y = 0; y < hh; y++) {
      const row = (y + n - 1) * W + n - 1, o = row + shift;
      for (let x = 0; x < ww; x++) { const df = P0[row + x] - P0[o + x]; drow[x] = df * df * k0; }
      for (let g = 1; g < G; g++) {
        const P = gp[g], k = inv[g];
        for (let x = 0; x < ww; x++) { const df = P[row + x] - P[o + x]; drow[x] += df * df * k; }
      }
      const hs = ring[y % 3];
      for (let x = 0; x < w; x++) hs[x] = drow[x] + drow[x + 1] + drow[x + 2];
      if (y < 2) continue;
      const yy = y - 2, ra = ring[yy % 3], rb = ring[(yy + 1) % 3], rc = ring[(yy + 2) % 3], at = (yy + n) * W + n + shift, p0 = yy * w;
      for (let x = 0; x < w; x++) {
        const excess = (ra[x] + rb[x] + rc[x]) / 9 - 2;   // noise alone gives a mean of 2 (in sd squared); only the excess counts as a difference
        const p = p0 + x;
        if (excess > cut[p]) continue;
        let wgt = 1;
        if (excess > 0) { const t = excess * invTau[p] * EXP_STEP, i = t | 0, f = t - i; wgt = EXP_TABLE[i] * (1 - f) + EXP_TABLE[i + 1] * f; }
        den[p] += wgt;
        if (A === 1) N0[p] += wgt * A0[at + x];
        else if (A === 2) { N0[p] += wgt * A0[at + x]; N1[p] += wgt * A1[at + x]; }
        else for (let a = 0; a < A; a++) num[a][p] += wgt * ap[a][at + x];
      }
    }
  }
  return num.map(plane => { for (let p = 0; p < plane.length; p++) plane[p] /= den[p]; return plane; });
}

export type TileOptions = Pick<OwnDenoiseOptions, 'strength' | 'chromaShare' | 'zones' | 'detailRestore' | 'search' | 'localGuard'>;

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
  /** 'fast' looks over a smaller neighbourhood (luminance 5 x 5 instead of 7 x 7, colour 7 x 7 instead of 9 x 9): about 1.8 times quicker, for live previews. 'dense' searches every offset (the original search, about 1.4 times slower than the default 'full', which skips every other far offset): about a fifth less noise left on real high-ISO frames. Default 'full'. */
  search?: 'full' | 'fast' | 'dense';
  /**
   * Local detail protection: each 16 px block of the luminance is checked for how much of its own structure survived, and
   * blocks that lost more than `1 - target` get part of the original back (smoothly across blocks), so a detailed corner is
   * protected while the smooth sky beside it is cleaned fully. Needs `TILE_HALO_LOCAL` pixels of halo around a tile.
   */
  localGuard?: { target: number };
}

/** Noise sd of the three stabilised planes (luminance and the two colour axes). Read once per picture so tiles agree. */
export interface PlaneSigmas { y: number; u: number; v: number; /** the stabilised green plane the detail guard reads */ g: number }

/** Stabilised green from the luminance and second colour planes: (r + g + b) / 3 - (r + b - 2 g) / 3. */
const greenOf = (Y: Float32Array, V: Float32Array) => { const G = new Float32Array(Y.length); for (let p = 0; p < G.length; p++) G[p] = Y[p] / SQ3 - V[p] * SQ6 / 3; return G; };

/** Pixels each way a tile must look beyond its edge for its interior to equal the whole-picture result. */
export const TILE_HALO = 10;
/** The halo with the local guard on: two 16 px blocks, so the blocks the guard weights read are whole and exact. */
export const TILE_HALO_LOCAL = 32;
/** Side of the blocks the local guard measures; global picture coordinates, so tiles agree. */
export const GUARD_BLOCK = 16;

const smoothstep = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
const SQ3 = Math.sqrt(3), SQ2 = Math.SQRT2, SQ6 = Math.sqrt(6);

/** Stabilised, orthonormal planes of a linear RGB block (three floats per pixel): luminance, and two colour axes. */
function stabilisedPlanes(lin: Float32Array, n: number, model: NoiseModel) {
  const Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const r = gat(lin[p * 3], model), g = gat(lin[p * 3 + 1], model), b = gat(lin[p * 3 + 2], model);
    Y[p] = (r + g + b) / SQ3; U[p] = (r - b) / SQ2; V[p] = (r + b - 2 * g) / SQ6;
  }
  return { Y, U, V };
}

/** Reads the noise sd of the stabilised planes from a block of linear pixels. */
export function planeSigmasOf(lin: Float32Array, width: number, height: number, model: NoiseModel): PlaneSigmas {
  const { Y, U, V } = stabilisedPlanes(lin, width * height, model);
  return { y: planeSigma(Y, width, height), u: planeSigma(U, width, height), v: planeSigma(V, width, height), g: planeSigma(greenOf(Y, V), width, height) };
}

/**
 * The denoise on linear light: `lin` is three floats per pixel (0 to 1), the result likewise. The engine behind the 8-bit
 * preview, the 16-bit master and the tiled runs, so all of them do the same maths. `sigmas` fixes the noise reading so
 * tiles of one picture agree; without it the block's own reading is used.
 */
export function denoiseLinear(lin: Float32Array, width: number, height: number, model: NoiseModel, options: TileOptions, sigmas?: PlaneSigmas): Float32Array {
  const n = width * height, s = options.strength, fast = options.search === 'fast', dense = options.search === 'dense', zoned = hasDenoiseZones(options.zones);
  const { Y, U, V } = stabilisedPlanes(lin, n, model);
  const sig = sigmas ?? { y: planeSigma(Y, width, height), u: planeSigma(U, width, height), v: planeSigma(V, width, height), g: planeSigma(greenOf(Y, V), width, height) };
  const bright = new Float32Array(n);
  for (let p = 0; p < n; p++) bright[p] = encode8(0.2126 * lin[p * 3] + 0.7152 * lin[p * 3 + 1] + 0.0722 * lin[p * 3 + 2]) / 255;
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
  const [Yd] = nonLocal([{ plane: Y, sigma: sig.y }], [Y], width, height, fast ? 2 : 3, local, dense ? 99 : 3);
  const restore = options.detailRestore ?? 1;
  if (restore > 0) for (let p = 0; p < n; p++) {
    const residual = Y[p] - Yd[p];
    Yd[p] += residual * restore * smoothstep((Math.abs(residual) / sig.y - 2.2) / 2);
  }
  // Colour: the same weighted averaging with a wider search, guided by luminance and colour together so it never
  // averages across an edge in either. (An earlier half-resolution version added error in flat areas and was dropped.)
  const [U2, V2] = nonLocal([{ plane: Yd, sigma: sig.y }, { plane: U, sigma: sig.u }, { plane: V, sigma: sig.v }], [U, V], width, height, fast ? 3 : 4, localChroma, dense ? 99 : 3);
  if (options.localGuard) protectDetail(greenOf(Y, V), greenOf(Yd, V2), [[Y, Yd], [U, U2], [V, V2]], width, height, sig.g, options.localGuard.target);
  const out = new Float32Array(lin.length);
  for (let p = 0; p < n; p++) {
    const y = Yd[p], u = U2[p], v = V2[p];
    out[p * 3] = gatInverse(y / SQ3 + u / SQ2 + v / SQ6, model);
    out[p * 3 + 1] = gatInverse(y / SQ3 - 2 * v / SQ6, model);
    out[p * 3 + 2] = gatInverse(y / SQ3 - u / SQ2 + v / SQ6, model);
  }
  return out;
}

/**
 * Local detail protection, read on the stabilised green (`Y` before, `Yd` after: the plane the detail measure uses) and applied by blending every plane in `blend` ([before, after] pairs) in place. Per 16 px block (the region's own
 * (0, 0) must sit on the picture's 16 px grid, which `ownDenoiseImage` guarantees, so blocks do not depend on the tiling) the share of real steps (above 4.5 noise sd, at 1 and
 * 3 px, the measure the global guard uses) that survived is read; a block that kept `r` of its structure gets the denoised result
 * with weight `min(1, (1 - target) / (1 - r))`, which would leave it at about `target` kept. Weights are interpolated between
 * block centres, so there are no visible seams. Blocks with little structure are left fully denoised.
 */
export function protectDetail(Y: Float32Array, Yd: Float32Array, blend: [Float32Array, Float32Array][], w: number, h: number, sigma: number, target: number): void {
  const B = GUARD_BLOCK, floor = 4.5 * sigma, nbx = Math.ceil(w / B), nby = Math.ceil(h / B);
  const alpha = new Float32Array(nbx * nby).fill(1);
  for (let by = 0; by < nby; by++) for (let bx = 0; bx < nbx; bx++) {
    const x1 = Math.min(w, (bx + 1) * B), y1 = Math.min(h, (by + 1) * B);
    let old = 0, keep = 0, edges = 0;
    for (let y = by * B; y < y1; y++) for (let x = bx * B; x < x1; x++) {
      const p = y * w + x;
      for (let d = 1; d <= 3; d += 2) {
        if (x + d < x1) { const step = Math.abs(Y[p] - Y[p + d]); if (step >= floor) { old += step; keep += Math.min(step, Math.abs(Yd[p] - Yd[p + d])); edges++; } }
        if (y + d < y1) { const step = Math.abs(Y[p] - Y[p + d * w]); if (step >= floor) { old += step; keep += Math.min(step, Math.abs(Yd[p] - Yd[p + d * w])); edges++; } }
      }
    }
    if (edges < 10 || !old) continue;
    const r = keep / old;
    if (r < target) alpha[by * nbx + bx] = Math.max(0, Math.min(1, (1 - target) / (1 - r)));
  }
  // Bilinear between block centres.
  const at = (bx: number, by: number) => alpha[Math.min(nby - 1, Math.max(0, by)) * nbx + Math.min(nbx - 1, Math.max(0, bx))];
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) / B - 0.5, by = Math.floor(fy), ty = fy - by;
    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) / B - 0.5, bx = Math.floor(fx), tx = fx - bx;
      const a = (at(bx, by) * (1 - tx) + at(bx + 1, by) * tx) * (1 - ty) + (at(bx, by + 1) * (1 - tx) + at(bx + 1, by + 1) * tx) * ty;
      if (a < 1) { const p = y * w + x; for (const [before, after] of blend) after[p] = before[p] + (after[p] - before[p]) * a; }
    }
  }
}

export interface OwnDenoiseResult { pixels: Uint8ClampedArray; model: NoiseModel | null; strength: number; note: string | null }

