import { decodeSrgb16, encodeSrgb16 } from './linearRgb16';
import type { Rgb16Image } from './master16';
import type { DenoiseZones } from './denoiseZones';
import {
  denoiseLinear, estimateNoiseModelFrom, encode8, gat, noiseModelFromIso, planeSigmasOf, SRGB_TO_LINEAR, TILE_HALO, TILE_HALO_LOCAL,
  planeSigma, type NoiseModel, type TileOptions, type OwnDenoiseOptions, type OwnDenoiseResult, type PlaneSigmas,
} from './ownDenoise';

/**
 * The denoise on real image buffers, one engine for every size and depth: 8-bit RGBA (the preview) and RGB16 (the
 * master and export). The picture is cut into tiles with a halo wide enough that each tile's interior equals the
 * whole-picture result, so memory stays bounded at any size and preview and export do the same maths. The noise model
 * and the stabilised noise levels are read once for the whole picture, so tiles never disagree at a seam.
 */
const TILE = 512;
const MAX_PIXELS = 80_000_000;

/** A picture the engine can read and write, in linear light. */
interface Frame {
  width: number; height: number;
  /** Linear RGB of pixel (x, y), clamped to the picture. */
  get(x: number, y: number, out: Float32Array, at: number): void;
  green(x: number, y: number): number;
  clipped(x: number, y: number): boolean;
  put(x: number, y: number, r: number, g: number, b: number): void;
}

function frame8(rgba: Uint8ClampedArray, out: Uint8ClampedArray, width: number, height: number): Frame {
  return {
    width, height,
    get(x, y, o, at) { const i = (y * width + x) * 4; o[at] = SRGB_TO_LINEAR[rgba[i]]; o[at + 1] = SRGB_TO_LINEAR[rgba[i + 1]]; o[at + 2] = SRGB_TO_LINEAR[rgba[i + 2]]; },
    green: (x, y) => SRGB_TO_LINEAR[rgba[(y * width + x) * 4 + 1]],
    clipped: (x, y) => { const v = rgba[(y * width + x) * 4 + 1]; return v === 0 || v === 255; },
    put(x, y, r, g, b) { const i = (y * width + x) * 4; out[i] = Math.round(encode8(r)); out[i + 1] = Math.round(encode8(g)); out[i + 2] = Math.round(encode8(b)); },
  };
}

function frame16(data: Uint16Array, out: Uint16Array, width: number, height: number): Frame {
  return {
    width, height,
    get(x, y, o, at) { const i = (y * width + x) * 3; o[at] = decodeSrgb16(data[i]); o[at + 1] = decodeSrgb16(data[i + 1]); o[at + 2] = decodeSrgb16(data[i + 2]); },
    green: (x, y) => decodeSrgb16(data[(y * width + x) * 3 + 1]),
    clipped: (x, y) => { const v = data[(y * width + x) * 3 + 1]; return v === 0 || v === 65535; },
    put(x, y, r, g, b) { const i = (y * width + x) * 3; out[i] = encodeSrgb16(r); out[i + 1] = encodeSrgb16(g); out[i + 2] = encodeSrgb16(b); },
  };
}

/** Linear pixels of the region [x0, x0+w) x [y0, y0+h), clamped at the picture's edge (the same replicate rule the engine pads with). */
function readRegion(f: Frame, x0: number, y0: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f.get(Math.min(f.width - 1, Math.max(0, x0 + x)), Math.min(f.height - 1, Math.max(0, y0 + y)), out, (y * w + x) * 3);
  return out;
}

const scaleZones = (zones: DenoiseZones | undefined, factor: number): DenoiseZones | undefined =>
  zones ? Object.fromEntries(Object.entries(zones).map(([k, v]) => [k, (v as number) * factor])) : zones;

/** Where the sample tiles for the shared noise reading sit: the whole picture when it is one tile, else a 3 x 3 grid of 256 px blocks. */
function sampleBlocks(width: number, height: number): { x: number; y: number; w: number; h: number }[] {
  if (width * height <= TILE * TILE) return [{ x: 0, y: 0, w: width, h: height }];
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) out.push({ x: Math.floor((width - 256) * (i + 0.5) / 3), y: Math.floor((height - 256) * (j + 0.5) / 3), w: 256, h: 256 });
  return out;
}

function median(values: number[]) { const s = [...values].sort((a, b) => a - b); return s[s.length >> 1]; }

function readSigmas(f: Frame, model: NoiseModel): PlaneSigmas {
  const reads = sampleBlocks(f.width, f.height).map(b => planeSigmasOf(readRegion(f, b.x, b.y, b.w, b.h), b.w, b.h, model));
  return { y: median(reads.map(r => r.y)), u: median(reads.map(r => r.u)), v: median(reads.map(r => r.v)), g: median(reads.map(r => r.g)) };
}

/** A 32 px block counts as 'well structured' only with this many real steps: at 24, the noise tails of a flat block at ISO 25600 (about 0.6% of its steps pass 4.5 sd) qualified and made the worst block read near 0 for any denoise. */
const MIN_BLOCK_EDGES = 64;

/** Detail kept on a common noise scale; see `detailKeptStabilised`. Inputs are linear green planes. */
export function detailKeptLinear(before: Float32Array, after: Float32Array, width: number, height: number, model: NoiseModel): { ratio: number; worstBlock: number; blocks: number } {
  const a = before.map(v => gat(v, model)), c = after.map(v => gat(v, model));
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
    if (edges < MIN_BLOCK_EDGES) continue;
    baseline += old; kept += keep; blocks++;
    worst = Math.min(worst, keep / old);
  }
  return { ratio: baseline ? kept / baseline : 1, worstBlock: worst, blocks };
}

/**
 * Full-resolution detail kept, judged where noise is uniform: both pictures go through the same variance-stabilising
 * transform (green channel), so one noise sd serves the whole frame, and a step only counts as structure above 4.5
 * noise deviations, so removed noise is not mistaken for lost detail. (The regional guardian's `scoreRegion` assumes
 * one noise level for the whole picture and misreads frames with dark and bright areas.)
 */
export function detailKeptStabilised(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number, model: NoiseModel) {
  const g = (px: Uint8ClampedArray) => { const o = new Float32Array(width * height); for (let p = 0; p < o.length; p++) o[p] = SRGB_TO_LINEAR[px[p * 4 + 1]]; return o; };
  return detailKeptLinear(g(before), g(after), width, height, model);
}

/** Built-in quality guard: the share of real structure that must survive overall, and in the worst well-structured 32 px block. */
export const GUARD_MIN_DETAIL = 0.9, GUARD_MIN_WORST_BLOCK = 0.4;
/** The global safety limit that stays on top of the local protection (a picture that still fails it gets a lower strength, or none). */
const SAFETY_MIN_DETAIL = 0.6, SAFETY_MIN_WORST_BLOCK = 0.15;
const GUARD_STEPS = [1, 0.75, 0.55, 0.35, 0.2, 0.12, 0.06] as const;

/** Strength of the local protection: each 16 px block ends up keeping about this share of its structure. */
export const LOCAL_GUARD_TARGET = 0.93;
const GUARD_BLOCK_SIZE = 128, GUARD_BLOCK_COUNT = 12, GUARD_SEPARATION = 384;

/** Up to twelve 128 px blocks with the most structure, at least 384 px apart (a large picture), or the whole picture when it is one tile. */
function guardBlocks(f: Frame): { x: number; y: number; w: number; h: number }[] {
  if (f.width * f.height <= TILE * TILE) return [{ x: 0, y: 0, w: f.width, h: f.height }];
  const S = GUARD_BLOCK_SIZE, cands: { x: number; y: number; w: number; h: number; score: number }[] = [];
  const nx = Math.floor(f.width / S), ny = Math.floor(f.height / S);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x0 = i * S, y0 = j * S; let score = 0;
    for (let y = 0; y < S; y += 2) for (let x = 0; x < S - 1; x += 2) score += Math.abs(f.green(x0 + x, y0 + y) - f.green(x0 + x + 1, y0 + y));
    cands.push({ x: x0, y: y0, w: S, h: S, score });
  }
  cands.sort((a, b) => b.score - a.score);
  const picked: typeof cands = [];
  for (const c of cands) {
    if (picked.length >= GUARD_BLOCK_COUNT) break;
    if (picked.every(p => Math.max(Math.abs(p.x - c.x), Math.abs(p.y - c.y)) >= GUARD_SEPARATION)) picked.push(c);
  }
  return picked;
}

/** What one tile gets: the strength and zones scaled by the global safety `factor`, and the local protection when the guard is on. */
function tileOptionsFor(options: OwnDenoiseOptions & GuardOption, factor: number): TileOptions {
  return { strength: options.strength * factor, chromaShare: options.chromaShare, detailRestore: options.detailRestore, search: options.search, zones: factor === 1 ? options.zones : scaleZones(options.zones, factor), localGuard: options.guard ? { target: LOCAL_GUARD_TARGET } : undefined };
}

interface Setup { model: NoiseModel; sigmas: PlaneSigmas }

function setup(f: Frame, options: OwnDenoiseOptions): Setup | null {
  const model = options.model ?? estimateNoiseModelFrom(f.green, f.clipped, f.width, f.height) ?? (options.iso ? noiseModelFromIso(options.iso) : null);
  return model ? { model, sigmas: readSigmas(f, model) } : null;
}

interface TileJob { tx: number; ty: number; w: number; h: number; hx0: number; hy0: number; bw: number; bh: number }

function tileJobs(f: Frame, halo: number): TileJob[] {
  const jobs: TileJob[] = [];
  for (let ty = 0; ty < f.height; ty += TILE) for (let tx = 0; tx < f.width; tx += TILE) {
    const w = Math.min(TILE, f.width - tx), h = Math.min(TILE, f.height - ty);
    const hx0 = tx > 0 ? halo : 0, hy0 = ty > 0 ? halo : 0;
    const hx1 = tx + w < f.width ? halo : 0, hy1 = ty + h < f.height ? halo : 0;
    jobs.push({ tx, ty, w, h, hx0, hy0, bw: w + hx0 + hx1, bh: h + hy0 + hy1 });
  }
  return jobs;
}

function writeTile(f: Frame, j: TileJob, out: Float32Array): void {
  for (let y = 0; y < j.h; y++) for (let x = 0; x < j.w; x++) {
    const i = ((y + j.hy0) * j.bw + x + j.hx0) * 3;
    f.put(j.tx + x, j.ty + y, out[i], out[i + 1], out[i + 2]);
  }
}

/** Pixels each way a tile looks beyond its edge: more with the local guard, whose 16 px blocks must be whole and exact. */
const haloFor = (o: TileOptions) => o.localGuard ? TILE_HALO_LOCAL : TILE_HALO;

/**
 * Only part of the picture (the 100% view's region, regionDetail.ts): the noise model and the guard still read the whole
 * frame, and every tile that touches `only` is run exactly as it would be for the whole picture, so those pixels are the
 * whole denoise's value for value. Tiles that do not touch it are left as they were (not denoised).
 */
export interface AreaOption { only?: { x: number; y: number; width: number; height: number } }

const touches = (j: TileJob, only: AreaOption['only']) => !only
  || (j.tx < only.x + only.width && j.tx + j.w > only.x && j.ty < only.y + only.height && j.ty + j.h > only.y);

/** Runs the engine over the whole picture (or the tiles touching `only`), tile by tile, writing through the frame. */
function runTiles(f: Frame, su: Setup, options: TileOptions, only?: AreaOption['only']): void {
  for (const j of tileJobs(f, haloFor(options))) {
    if (touches(j, only)) writeTile(f, j, denoiseLinear(readRegion(f, j.tx - j.hx0, j.ty - j.hy0, j.bw, j.bh), j.bw, j.bh, su.model, options, su.sigmas));
  }
}

/**
 * One tile's work for a 16-bit master, self-contained so it can run on another thread: the raw sRGB samples of the tile with
 * its halo in, the denoised interior (encoded, cropped) out. Decoding and encoding happen on the worker, not the caller.
 */
export interface TileTask { src: Uint16Array; width: number; height: number; model: NoiseModel; options: TileOptions; sigmas: PlaneSigmas; crop: { x: number; y: number; w: number; h: number } }
export type TileRunner = (task: TileTask) => Promise<Uint16Array>;
/** What a worker does with a tile: the same decode, engine and encode as the in-line path, so threads never change the result. */
export function runTileTask(t: TileTask): Uint16Array {
  const lin = new Float32Array(t.src.length);
  for (let i = 0; i < lin.length; i++) lin[i] = decodeSrgb16(t.src[i]);
  const out = denoiseLinear(lin, t.width, t.height, t.model, t.options, t.sigmas), { x, y, w, h } = t.crop, res = new Uint16Array(w * h * 3);
  for (let r = 0; r < h; r++) for (let c = 0; c < w * 3; c++) res[r * w * 3 + c] = encodeSrgb16(out[((y + r) * t.width + x) * 3 + c]);
  return res;
}

/** Like `runTiles` for a 16-bit master, with at most `concurrency` tiles in flight on `runner` (a thread pool). Memory stays bounded by the tiles in flight. */
async function runTilesParallel(image: Rgb16Image, out: Uint16Array, su: Setup, options: TileOptions, runner: TileRunner, concurrency: number, only?: AreaOption['only']): Promise<void> {
  const f = { width: image.width, height: image.height }, jobs = tileJobs(f as Frame, haloFor(options)).filter((j) => touches(j, only));
  let next = 0;
  const lane = async () => {
    for (let k = next++; k < jobs.length; k = next++) {
      const j = jobs[k], x0 = j.tx - j.hx0, y0 = j.ty - j.hy0, src = new Uint16Array(j.bw * j.bh * 3);
      for (let y = 0; y < j.bh; y++) src.set(image.data.subarray(((y0 + y) * image.width + x0) * 3, ((y0 + y) * image.width + x0 + j.bw) * 3), y * j.bw * 3);
      const res = await runner({ src, width: j.bw, height: j.bh, model: su.model, options, sigmas: su.sigmas, crop: { x: j.hx0, y: j.hy0, w: j.w, h: j.h } });
      for (let y = 0; y < j.h; y++) out.set(res.subarray(y * j.w * 3, (y + 1) * j.w * 3), ((j.ty + y) * image.width + j.tx) * 3);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, lane));
}

/** Largest strength factor at which every guard block keeps its detail, or 0 when none does. */
function guardFactor(f: Frame, su: Setup, options: OwnDenoiseOptions & GuardOption): number {
  const blocks = guardBlocks(f);
  // The local protection does the fine work, so the global limit is a safety net: looser than the report's thresholds.
  const minDetail = options.guard ? SAFETY_MIN_DETAIL : GUARD_MIN_DETAIL, minWorst = options.guard ? SAFETY_MIN_WORST_BLOCK : GUARD_MIN_WORST_BLOCK;
  for (const factor of GUARD_STEPS) {
    let ok = true;
    for (const b of blocks) {
      const halo = haloFor(tileOptionsFor(options, 1)), x0 = Math.max(0, b.x - halo), y0 = Math.max(0, b.y - halo), x1 = Math.min(f.width, b.x + b.w + halo), y1 = Math.min(f.height, b.y + b.h + halo);
      const bw = x1 - x0, bh = y1 - y0, lin = readRegion(f, x0, y0, bw, bh);
      const out = denoiseLinear(lin, bw, bh, su.model, tileOptionsFor(options, factor), su.sigmas);
      const before = new Float32Array(b.w * b.h), after = new Float32Array(b.w * b.h);
      for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) { const i = ((b.y - y0 + y) * bw + b.x - x0 + x) * 3 + 1; before[y * b.w + x] = lin[i]; after[y * b.w + x] = out[i]; }
      const score = detailKeptLinear(before, after, b.w, b.h, su.model);
      if (!(score.ratio >= minDetail && score.worstBlock >= minWorst)) { ok = false; break; }
    }
    if (ok) return factor;
  }
  return 0;
}

const UNREADABLE = 'The noise could not be read, so nothing was changed.';
const REFUSED = 'Fine detail would have been lost at every strength, so nothing was changed.';
const REDUCED = 'Strength was reduced to keep fine detail.';

function validate(width: number, height: number, length: number, stride: number, strength: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 16 || height < 16 || width * height > MAX_PIXELS || length !== width * height * stride) throw new RangeError('Invalid denoise input.');
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) throw new RangeError('Strength must be 0 to 1.');
}

export interface GuardOption { /** Back the strength off when detail would be lost (default false). */ guard?: boolean }

/** 8-bit RGBA in, new 8-bit RGBA out (the input is never modified). */
export function ownDenoise(rgba: Uint8ClampedArray, width: number, height: number, options: OwnDenoiseOptions & GuardOption): OwnDenoiseResult & { guarded: boolean } {
  validate(width, height, rgba.length, 4, options.strength);
  const out = new Uint8ClampedArray(rgba);
  if (!options.strength && !options.zones) return { pixels: out, model: null, strength: 0, note: null, guarded: false };
  const f = frame8(rgba, out, width, height), su = setup(f, options);
  if (!su) return { pixels: out, model: null, strength: 0, note: UNREADABLE, guarded: false };
  const factor = options.guard ? guardFactor(f, su, options) : 1;
  if (!factor) return { pixels: out, model: su.model, strength: 0, note: REFUSED, guarded: true };
  runTiles(f, su, tileOptionsFor(options, factor));
  return { pixels: out, model: su.model, strength: options.strength * factor, note: factor < 1 ? REDUCED : null, guarded: factor < 1 };
}

/** The same as `ownDenoise` with the quality guard on. */
export const guardedOwnDenoise = (rgba: Uint8ClampedArray, width: number, height: number, options: OwnDenoiseOptions) => ownDenoise(rgba, width, height, { ...options, guard: true });

/** RGB16 master in, new RGB16 data out (the input is never modified): the same engine and maths as the 8-bit preview. */
export function ownDenoiseRgb16(image: Rgb16Image, options: OwnDenoiseOptions & GuardOption & AreaOption): { data: Uint16Array; model: NoiseModel | null; strength: number; note: string | null; guarded: boolean } {
  validate(image.width, image.height, image.data.length, 3, options.strength);
  const out = new Uint16Array(image.data);
  if (!options.strength && !options.zones) return { data: out, model: null, strength: 0, note: null, guarded: false };
  const f = frame16(image.data, out, image.width, image.height), su = setup(f, options);
  if (!su) return { data: out, model: null, strength: 0, note: UNREADABLE, guarded: false };
  const factor = options.guard ? guardFactor(f, su, options) : 1;
  if (!factor) return { data: out, model: su.model, strength: 0, note: REFUSED, guarded: true };
  runTiles(f, su, tileOptionsFor(options, factor), options.only);
  return { data: out, model: su.model, strength: options.strength * factor, note: factor < 1 ? REDUCED : null, guarded: factor < 1 };
}

export interface ParallelOption { runner: TileRunner; /** Tiles in flight at once (default 4). */ concurrency?: number }

/** `ownDenoiseRgb16` with the tiles spread over a thread pool. The result is the same as the in-line one, value for value. */
export async function ownDenoiseRgb16Parallel(image: Rgb16Image, options: OwnDenoiseOptions & GuardOption & ParallelOption & AreaOption): Promise<{ data: Uint16Array; model: NoiseModel | null; strength: number; note: string | null; guarded: boolean }> {
  validate(image.width, image.height, image.data.length, 3, options.strength);
  const out = new Uint16Array(image.data);
  if (!options.strength && !options.zones) return { data: out, model: null, strength: 0, note: null, guarded: false };
  const f = frame16(image.data, out, image.width, image.height), su = setup(f, options);
  if (!su) return { data: out, model: null, strength: 0, note: UNREADABLE, guarded: false };
  const factor = options.guard ? guardFactor(f, su, options) : 1;
  if (!factor) return { data: out, model: su.model, strength: 0, note: REFUSED, guarded: true };
  await runTilesParallel(image, out, su, tileOptionsFor(options, factor), options.runner, options.concurrency ?? 4, options.only);
  return { data: out, model: su.model, strength: options.strength * factor, note: factor < 1 ? REDUCED : null, guarded: factor < 1 };
}
