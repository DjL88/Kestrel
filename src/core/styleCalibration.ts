/**
 * "Learn my style from my library": a one-off, opt-in, on-device calibration from pairs of a RAW and the person's own
 * finished JPEG of it (exported from Lightroom, Capture One, Kestrel or anything else).
 *
 * For each pair, the RAW's neutral Kestrel develop and the final JPEG are aligned (crops and resizes are found and
 * recorded, never fitted: src/core/styleAlign.ts in the app, crates/kestrel-raw/src/camera_profile/style.rs on the
 * desktop tool) and sampled on a grid. This module then finds the global recipe, in Kestrel's own slider units, that
 * best turns the neutral samples into the final ones. It inverts Kestrel's actual tone maths (`applyPhotoEditLinear`,
 * the same code the screen and export run), not a copy of it, so a slider value learnt here means exactly what that
 * slider does in the editor.
 *
 * Honest limits: only global sliders are learnt (exposure, contrast, highlights, shadows, whites, blacks, warmth,
 * tint, saturation, vibrance). A pair whose final is black and white, whose fit stays poor, or whose error is uneven
 * across the frame (heavy local edits: masks, brushes, gradients) is left out, with its reason counted. Another
 * editor's curves, profiles and local work can only be approximated by these sliders; the fit error says how well.
 *
 * Pure: no files, no network. Nothing here is ever sent anywhere.
 */
import { applyPhotoEditLinear, type PhotoEdit } from './photoEdits';
import { STYLE_KEYS, samplesFromOutcome, styleCameraKey, type StyleKey, type StyleSample } from './editStyle';
import { normaliseCamera } from './editLearning';

export const STYLE_SAMPLES_SCHEMA = 'kestrel-style-samples/1';

/** One pair's aligned samples. Numbers and fixed words only: no file names, paths, dates, GPS or serial numbers. */
export interface StylePairSamples {
  /** Opaque hash of the pair, for resuming; never a path. */
  id: string;
  camera: { make: string; model: string };
  iso: number | null;
  /** Which software made the final JPEG, as a fixed key ('lightroom', 'capture-one', 'inflight', 'other', ...). */
  editor: string;
  pairedBy: 'same-folder' | 'capture-time';
  /** The final's frame inside the neutral develop, as fractions of its width and height. Recorded, not fitted. */
  crop: { x: number; y: number; w: number; h: number };
  /** Alignment score (normalised cross-correlation of structure), 0 to 1. */
  alignment: number;
  /** Grid columns and rows; the samples are row by row. */
  grid: [number, number];
  /** Display-encoded sRGB, 0 to 255, three per sample: the neutral develop. */
  neutral: number[];
  /** The same positions in the final JPEG. */
  final: number[];
  /** Auto's scene kind on the neutral develop, when the producer measured it. */
  scene?: string;
}

/** The global sliders the calibration learns, in Kestrel's own units. */
export const FIT_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'warmth', 'tint', 'colour', 'vibrance'] as const;
export type FitKey = typeof FIT_KEYS[number];
export type FitRecipe = Record<FitKey, number>;

/** Slider ranges the fit searches (inside the renderer's own limits; colour stops short of -2, which is monochrome). */
export const FIT_LIMITS: Record<FitKey, readonly [number, number]> = {
  exposure: [-5, 5], contrast: [-2, 2], highlights: [-2, 2], shadows: [-2, 2], whites: [-2, 2], blacks: [-2, 2],
  warmth: [-1, 1], tint: [-1, 1], colour: [-1.5, 1.5], vibrance: [-2, 2],
};

export type LeftOutReason =
  | 'malformed' | 'too-few-samples' | 'not-aligned' | 'black-and-white' | 'heavy-local-edits' | 'poor-fit';

export interface PairFit {
  id: string;
  camera: string;
  /** The personal style's camera key (`styleCameraKey` of `normaliseCamera`), the same one Auto's leaning asks with. */
  cameraKey?: string;
  iso: number | null;
  editor: string;
  scene?: string;
  recipe: FitRecipe;
  /** Root-mean-square error after the fit, in 8-bit levels. */
  rmse: number;
  /** The same error before any fit (neutral against final), for scale. */
  rmseNeutral: number;
  /** Largest regional mean error (levels) after the fit: large when local edits were made. */
  regional: number;
  crop: StylePairSamples['crop'];
}

/** Minimum alignment score accepted (the same threshold as the camera-look tool's alignment). */
export const MIN_ALIGNMENT = 0.5;
export const MIN_SAMPLES = 200;
/** A fit worse than this many levels RMS is not trusted. */
export const MAX_RMSE = 14;
/** A region whose mean error stays above this many levels after the fit marks heavy local edits. */
export const MAX_REGIONAL = 12;

const TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const median = (values: readonly number[]): number => {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Reads one pair's samples strictly: anything unexpected (including an extra field) is refused. */
export function parsePairSamples(raw: unknown): StylePairSamples | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const allowed = new Set(['id', 'camera', 'iso', 'editor', 'pairedBy', 'crop', 'alignment', 'grid', 'neutral', 'final', 'scene']);
  if (Object.keys(r).some((k) => !allowed.has(k))) return null;
  const cam = r.camera as Record<string, unknown> | undefined;
  const crop = r.crop as Record<string, unknown> | undefined;
  const grid = r.grid as unknown[];
  if (typeof r.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(r.id)) return null;
  if (!cam || typeof cam.make !== 'string' || typeof cam.model !== 'string' || Object.keys(cam).length !== 2) return null;
  if (!(r.iso === null || (finite(r.iso) && r.iso > 0))) return null;
  if (typeof r.editor !== 'string' || !/^[a-z0-9-]{1,32}$/.test(r.editor)) return null;
  if (r.pairedBy !== 'same-folder' && r.pairedBy !== 'capture-time') return null;
  if (!crop || !['x', 'y', 'w', 'h'].every((k) => finite(crop[k]) && (crop[k] as number) >= 0 && (crop[k] as number) <= 1.0001)) return null;
  if (!finite(r.alignment) || !Array.isArray(grid) || grid.length !== 2 || !grid.every((g) => Number.isInteger(g) && (g as number) > 0)) return null;
  const n = (grid[0] as number) * (grid[1] as number) * 3;
  const okArray = (a: unknown): a is number[] => Array.isArray(a) && a.length === n && a.every((v) => Number.isInteger(v) && v >= 0 && v <= 255);
  if (!okArray(r.neutral) || !okArray(r.final)) return null;
  if (r.scene !== undefined && (typeof r.scene !== 'string' || !/^[a-z-]{1,24}$/.test(r.scene))) return null;
  return {
    id: r.id, camera: { make: cam.make.slice(0, 64), model: cam.model.slice(0, 64) }, iso: r.iso as number | null, editor: r.editor,
    pairedBy: r.pairedBy, crop: { x: crop.x as number, y: crop.y as number, w: crop.w as number, h: crop.h as number },
    alignment: r.alignment, grid: [grid[0] as number, grid[1] as number], neutral: r.neutral, final: r.final,
    ...(r.scene ? { scene: r.scene as string } : {}),
  };
}

/** A camera's display name: the make once, then the model ("NIKON CORPORATION" + "NIKON Z 8" → "Nikon Z 8"). */
export function cameraName(make: string, model: string): string {
  const tidy = (s: string) => s.trim().replace(/\s+/g, ' ');
  const brand = tidy(make).split(' ')[0] ?? '';
  let m = tidy(model);
  const title = (w: string) => (w.length > 1 && w === w.toUpperCase() && /^[A-Z]+$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w);
  if (brand && m.toLowerCase().startsWith(brand.toLowerCase())) m = m.slice(brand.length).trim();
  const b = title(brand);
  return [b, m].filter(Boolean).join(' ') || 'Unknown camera';
}

const isBlackAndWhite = (s: StylePairSamples): boolean => {
  const chroma = (a: number[]) => {
    const out: number[] = [];
    for (let i = 0; i < a.length; i += 3) out.push(Math.max(a[i], a[i + 1], a[i + 2]) - Math.min(a[i], a[i + 1], a[i + 2]));
    return out;
  };
  const finalChroma = chroma(s.final);
  const p90 = [...finalChroma].sort((a, b) => a - b)[Math.floor(finalChroma.length * 0.9)] ?? 0;
  return median(finalChroma) <= 2 && p90 <= 4 && median(chroma(s.neutral)) > 4;
};

export const NEUTRAL_RECIPE: FitRecipe = Object.fromEntries(FIT_KEYS.map((k) => [k, 0])) as FitRecipe;

export const toEdit = (r: FitRecipe): PhotoEdit => ({ ...r });

interface Prepared {
  linear: Float32Array;
  target: Float32Array;
  weight: Float32Array;
  scratch: Float32Array;
  count: number;
}

function prepare(s: StylePairSamples): Prepared {
  const count = s.neutral.length / 3;
  const linear = new Float32Array(count * 4);
  const target = new Float32Array(count * 3);
  const weight = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      linear[i * 4 + c] = TO_LINEAR[s.neutral[i * 3 + c]];
      target[i * 3 + c] = s.final[i * 3 + c] / 255;
    }
    linear[i * 4 + 3] = 1;
    // Clipped in the final (or the neutral) says little about a slider: such samples count a tenth.
    const f = [s.final[i * 3], s.final[i * 3 + 1], s.final[i * 3 + 2]];
    const nn = [s.neutral[i * 3], s.neutral[i * 3 + 1], s.neutral[i * 3 + 2]];
    const clipped = f.some((v) => v >= 254 || v <= 1) || nn.some((v) => v >= 254);
    weight[i] = clipped ? 0.1 : 1;
  }
  return { linear, target, weight, scratch: new Float32Array(count * 4), count };
}

function render(p: Prepared, recipe: FitRecipe): Float32Array {
  p.scratch.set(p.linear);
  applyPhotoEditLinear(p.scratch, toEdit(recipe));
  return p.scratch;
}

/**
 * The pull towards 0 per slider. Whites and exposure (and blacks, contrast, highlights) can make nearly the same change
 * on a photo with few near-white tones, so the tone sliders are pulled harder: of two recipes that look the same, the
 * one with fewer tone moves wins, and exposure, white balance and saturation carry the main change.
 */
const RIDGE: Record<FitKey, number> = {
  exposure: 1e-7, warmth: 1e-7, tint: 1e-7, colour: 1e-7, vibrance: 1e-6,
  contrast: 1e-6, highlights: 1e-6, shadows: 1e-6, whites: 2e-6, blacks: 1e-6,
};

/** Weighted mean squared error in 0..1 units, plus a small pull towards 0 so sliders the photo cannot tell apart stay at 0. */
function loss(p: Prepared, recipe: FitRecipe): number {
  const out = render(p, recipe);
  let sum = 0;
  let wsum = 0;
  for (let i = 0; i < p.count; i += 1) {
    const w = p.weight[i];
    for (let c = 0; c < 3; c += 1) {
      const d = out[i * 4 + c] - p.target[i * 3 + c];
      sum += w * d * d;
    }
    wsum += 3 * w;
  }
  let ridge = 0;
  for (const k of FIT_KEYS) ridge += RIDGE[k] * recipe[k] * recipe[k];
  return sum / Math.max(1e-9, wsum) + ridge;
}

function errors(p: Prepared, recipe: FitRecipe, grid: [number, number]): { rmse: number; regional: number } {
  const out = render(p, recipe);
  let sum = 0;
  let n = 0;
  // Regions: a 4 x 4 split of the grid; mean signed luminance error per region.
  const regions = new Float64Array(16);
  const counts = new Float64Array(16);
  for (let i = 0; i < p.count; i += 1) {
    if (p.weight[i] < 1) continue;
    let lum = 0;
    for (let c = 0; c < 3; c += 1) {
      const d = (out[i * 4 + c] - p.target[i * 3 + c]) * 255;
      sum += d * d;
      n += 1;
      lum += d * [0.2126, 0.7152, 0.0722][c];
    }
    const gx = i % grid[0];
    const gy = Math.floor(i / grid[0]);
    const r = Math.min(3, Math.floor((gy * 4) / grid[1])) * 4 + Math.min(3, Math.floor((gx * 4) / grid[0]));
    regions[r] += lum;
    counts[r] += 1;
  }
  let regional = 0;
  for (let r = 0; r < 16; r += 1) if (counts[r] >= 8) regional = Math.max(regional, Math.abs(regions[r] / counts[r]));
  return { rmse: n ? Math.sqrt(sum / n) : Infinity, regional };
}

/**
 * Search directions: each slider alone, plus the valleys where two sliders nearly cancel (more exposure with lower
 * whites, or more contrast with lifted shadows), so the search can slide along them instead of stalling.
 * Whites w scales by about e^(0.08 w) and exposure e by e^(0.277 e), hence the 3.47.
 */
const DIRECTIONS: readonly (readonly [FitKey, number][])[] = [
  ...FIT_KEYS.map((key) => [[key, 1]] as [FitKey, number][]),
  [['exposure', 1], ['whites', -3.47]],
  [['exposure', 1], ['blacks', 1]],
  [['contrast', 1], ['shadows', 1]],
  [['contrast', 1], ['highlights', -1]],
  [['whites', 1], ['highlights', -1]],
];

/** A starting point from simple statistics, so the search begins near the answer. */
function initialGuess(p: Prepared): FitRecipe {
  const ratios: number[] = [];
  const warm: number[] = [];
  const tint: number[] = [];
  for (let i = 0; i < p.count; i += 1) {
    if (p.weight[i] < 1) continue;
    const ln = 0.2126 * p.linear[i * 4] + 0.7152 * p.linear[i * 4 + 1] + 0.0722 * p.linear[i * 4 + 2];
    const t = [0, 1, 2].map((c) => TO_LINEAR[Math.round(p.target[i * 3 + c] * 255)]);
    const lt = 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
    if (ln > 0.02 && ln < 0.6 && lt > 0.01) ratios.push(Math.log2(lt / ln));
    const n = [p.linear[i * 4], p.linear[i * 4 + 1], p.linear[i * 4 + 2]];
    if (n.every((v) => v > 0.02) && t.every((v) => v > 0.02)) {
      warm.push(Math.log((t[0] / t[2]) / (n[0] / n[2])) / 2);
      tint.push(Math.log(((t[0] * t[2]) / (t[1] * t[1])) / ((n[0] * n[2]) / (n[1] * n[1]))) / 2);
    }
  }
  const r = { ...NEUTRAL_RECIPE };
  r.exposure = clamp(median(ratios) / 0.4, -5, 5);
  // (1 + 0.08 w) / (1 - 0.08 w) ≈ e^(0.16 w), so w ≈ ln-ratio / 0.16; tint moves R·B/G² by ≈ e^(0.3356 t).
  r.warmth = clamp((median(warm) * 2) / 0.16, -1, 1);
  r.tint = clamp((median(tint) * 2) / 0.3356, -1, 1);
  return r;
}

/**
 * The recipe that best maps the neutral samples to the final ones: coordinate search with shrinking steps over
 * Kestrel's own render, from a statistical starting point. Deterministic.
 */
export function fitRecipe(s: StylePairSamples): { recipe: FitRecipe; rmse: number; rmseNeutral: number; regional: number } {
  const p = prepare(s);
  let best = initialGuess(p);
  let bestLoss = loss(p, best);
  const neutralLoss = loss(p, NEUTRAL_RECIPE);
  if (neutralLoss < bestLoss) {
    best = { ...NEUTRAL_RECIPE };
    bestLoss = neutralLoss;
  }
  const descend = (from: FitRecipe, fromLoss: number, startStep: number): [FitRecipe, number] => {
    let b = from;
    let bl = fromLoss;
    let step = startStep;
    while (step >= 0.004) {
      let improved = true;
      let rounds = 0;
      while (improved && rounds < 12) {
        improved = false;
        rounds += 1;
        for (const direction of DIRECTIONS) {
          for (const sign of [1, -1]) {
            let moved = false;
            for (;;) {
              const trial = { ...b };
              let changed = false;
              for (const [key, weight] of direction) {
                const [lo, hi] = FIT_LIMITS[key];
                trial[key] = clamp(b[key] + sign * step * weight, lo, hi);
                if (trial[key] !== b[key]) changed = true;
              }
              if (!changed) break;
              const l = loss(p, trial);
              if (l < bl - 1e-12) {
                b = trial;
                bl = l;
                improved = true;
                moved = true;
              } else break;
            }
            if (moved) break;
          }
        }
      }
      step /= 2;
    }
    return [b, bl];
  };
  [best, bestLoss] = descend(best, bestLoss, 0.4);
  // Coordinate steps can stall in a valley where two sliders cancel (exposure up, whites down). Try each tone slider
  // at 0 with the rest re-fitted; keep it when that is at least as good (the pull towards 0 then decides).
  for (const key of ['whites', 'blacks', 'contrast', 'highlights', 'shadows', 'vibrance'] as const) {
    if (best[key] === 0) continue;
    const [trial, l] = descend({ ...best, [key]: 0 }, loss(p, { ...best, [key]: 0 }), 0.1);
    if (l <= bestLoss) {
      best = trial;
      bestLoss = l;
    }
  }
  const rounded = Object.fromEntries(FIT_KEYS.map((k) => [k, Math.round(best[k] * 100) / 100])) as FitRecipe;
  const after = errors(p, best, s.grid);
  const before = errors(p, NEUTRAL_RECIPE, s.grid);
  return { recipe: rounded, rmse: after.rmse, rmseNeutral: before.rmse, regional: after.regional };
}

/** Fit one pair, or say plainly why it is left out. */
export function fitPair(s: StylePairSamples): PairFit | { id: string; reason: LeftOutReason } {
  if (s.neutral.length / 3 < MIN_SAMPLES) return { id: s.id, reason: 'too-few-samples' };
  if (!(s.alignment >= MIN_ALIGNMENT)) return { id: s.id, reason: 'not-aligned' };
  if (isBlackAndWhite(s)) return { id: s.id, reason: 'black-and-white' };
  const f = fitRecipe(s);
  if (f.regional > MAX_REGIONAL) return { id: s.id, reason: 'heavy-local-edits' };
  if (f.rmse > MAX_RMSE) return { id: s.id, reason: 'poor-fit' };
  return {
    id: s.id, camera: cameraName(s.camera.make, s.camera.model), ...cameraKeyOf(s), iso: s.iso, editor: s.editor, ...(s.scene ? { scene: s.scene } : {}),
    recipe: f.recipe, rmse: Math.round(f.rmse * 100) / 100, rmseNeutral: Math.round(f.rmseNeutral * 100) / 100,
    regional: Math.round(f.regional * 100) / 100, crop: s.crop,
  };
}

function cameraKeyOf(s: StylePairSamples): { cameraKey?: string } {
  const camera = normaliseCamera(s.camera.make, s.camera.model);
  return camera ? { cameraKey: styleCameraKey(camera.make, camera.model) } : {};
}

export const isFit = (r: PairFit | { id: string; reason: LeftOutReason }): r is PairFit => 'recipe' in r;

// ---------------------------------------------------------------- aggregates

/** Pairs needed before a group (a camera, or an ISO band / scene within it) gets its own aggregate. */
export const MIN_GROUP = 5;

export type IsoBand = 'low' | 'mid' | 'high';
export const isoBand = (iso: number | null): IsoBand | null => (iso == null ? null : iso <= 800 ? 'low' : iso <= 3200 ? 'mid' : 'high');

export interface SliderStat {
  /** Robust centre (median) in slider units. */
  median: number;
  /** Robust spread (1.4826 × median absolute deviation). */
  spread: number;
}

export interface GroupStats {
  pairs: number;
  confidence: 'low' | 'medium' | 'high';
  sliders: Record<FitKey, SliderStat>;
  /** Median fit error, in levels. */
  rmse: number;
}

export interface CameraStyle extends GroupStats {
  camera: string;
  byIso: Partial<Record<IsoBand, GroupStats>>;
  byScene: Record<string, GroupStats>;
}

export interface Calibration {
  schema: 'kestrel-style-calibration/1';
  pairsOffered: number;
  pairsUsed: number;
  leftOut: Partial<Record<LeftOutReason, number>>;
  cameras: CameraStyle[];
}

function stats(fits: readonly PairFit[]): GroupStats {
  const sliders = {} as Record<FitKey, SliderStat>;
  for (const k of FIT_KEYS) {
    const v = fits.map((f) => f.recipe[k]);
    const m = median(v);
    sliders[k] = { median: Math.round(m * 100) / 100, spread: Math.round(1.4826 * median(v.map((x) => Math.abs(x - m))) * 100) / 100 };
  }
  const n = fits.length;
  return { pairs: n, confidence: n >= 40 ? 'high' : n >= 12 ? 'medium' : 'low', sliders, rmse: Math.round(median(fits.map((f) => f.rmse)) * 100) / 100 };
}

export function aggregate(results: readonly (PairFit | { id: string; reason: LeftOutReason })[], offered = results.length): Calibration {
  const leftOut: Calibration['leftOut'] = {};
  const fits: PairFit[] = [];
  for (const r of results) {
    if (isFit(r)) fits.push(r);
    else leftOut[r.reason] = (leftOut[r.reason] ?? 0) + 1;
  }
  const byCamera = new Map<string, PairFit[]>();
  for (const f of fits) byCamera.set(f.camera, [...(byCamera.get(f.camera) ?? []), f]);
  const cameras: CameraStyle[] = [];
  for (const [camera, list] of [...byCamera].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const byIso: CameraStyle['byIso'] = {};
    for (const band of ['low', 'mid', 'high'] as const) {
      const sub = list.filter((f) => isoBand(f.iso) === band);
      if (sub.length >= MIN_GROUP && sub.length < list.length) byIso[band] = stats(sub);
    }
    const byScene: CameraStyle['byScene'] = {};
    for (const scene of new Set(list.map((f) => f.scene).filter((s): s is string => Boolean(s)))) {
      const sub = list.filter((f) => f.scene === scene);
      if (sub.length >= MIN_GROUP && sub.length < list.length) byScene[scene] = stats(sub);
    }
    cameras.push({ camera, ...stats(list), byIso, byScene });
  }
  return { schema: 'kestrel-style-calibration/1', pairsOffered: offered, pairsUsed: fits.length, leftOut, cameras };
}

// ---------------------------------------------------------------- plain summary

/** How large a median must be before the summary mentions it, per slider. */
const NOTICE: Record<FitKey, number> = {
  exposure: 0.15, contrast: 0.1, highlights: 0.1, shadows: 0.1, whites: 0.1, blacks: 0.1, warmth: 0.05, tint: 0.05, colour: 0.08, vibrance: 0.1,
};

export interface SummaryNote {
  key: FitKey;
  /** 'up' = more (brighter, warmer, richer...), 'down' = less. */
  direction: 'up' | 'down';
  amount: number;
  /** 'slightly' below twice the notice level. */
  size: 'slightly' | 'clearly';
}

/** At most `max` notes per camera, largest first (relative to the notice level), only where the spread is consistent. */
export function summaryNotes(camera: GroupStats, max = 2): SummaryNote[] {
  return FIT_KEYS
    .map((key) => ({ key, ...camera.sliders[key] }))
    .filter((s) => Math.abs(s.median) >= NOTICE[s.key] && s.spread <= Math.max(Math.abs(s.median) * 2, NOTICE[s.key] * 2))
    .sort((a, b) => Math.abs(b.median) / NOTICE[b.key] - Math.abs(a.median) / NOTICE[a.key])
    .slice(0, max)
    .map((s) => ({ key: s.key, direction: s.median > 0 ? 'up' : 'down', amount: s.median, size: Math.abs(s.median) >= 2 * NOTICE[s.key] ? 'clearly' : 'slightly' }));
}

// ---------------------------------------------------------------- seeding the personal style

/** Most prior examples kept per slider and camera, so real edits always make up most of what is learnt. */
export const MAX_PRIORS_PER_KEY = 12;

/**
 * Turn fitted pairs into the personal style's prior examples. editStyle learns "how much of Auto's change you keep",
 * so each pair needs Auto's own suggestion for its neutral develop (`autoFor`, measured on the same samples). Sliders
 * Auto would not change teach nothing and are skipped. Samples are marked `prior`, so they count less than real edits,
 * can be shown apart and removed.
 */
export function priorSamples(fits: readonly PairFit[], autoFor: (fit: PairFit) => Partial<PhotoEdit> | null, at = Date.now()): StyleSample[] {
  const out: StyleSample[] = [];
  const perKey = new Map<string, number>();
  fits.forEach((fit, index) => {
    const auto = autoFor(fit);
    if (!auto) return;
    const base: PhotoEdit = { exposure: 0, warmth: 0, colour: 0 };
    const applied: PhotoEdit = { ...base, ...auto };
    const final: PhotoEdit = { ...base, ...fit.recipe };
    for (const sample of samplesFromOutcome({ base, applied, final, at: at - (fits.length - index), ...(fit.cameraKey ? { camera: fit.cameraKey } : {}) })) {
      const bucket = `${sample.key}:${sample.camera ?? ''}`;
      const n = perKey.get(bucket) ?? 0;
      if (n >= MAX_PRIORS_PER_KEY) continue;
      perKey.set(bucket, n + 1);
      out.push({ ...sample, prior: true });
    }
  });
  return out;
}

export const STYLE_FIT_KEYS: readonly StyleKey[] = STYLE_KEYS.filter((k): k is StyleKey & FitKey => (FIT_KEYS as readonly string[]).includes(k));
