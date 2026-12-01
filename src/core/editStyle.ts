/**
 * Personal editing style (x-spec-personal-style, x-workflow-style): one small learner that notices how a person treats
 * Auto's suggestions and leans future suggestions towards it. Pure and offline: the caller keeps the style on this
 * device and nothing here is ever sent anywhere.
 *
 * What it learns, per slider: how much of Auto's change the person keeps. Kept as suggested counts as 1, undone counts
 * as 0, halved counts as 0.5, pushed further counts as up to 2. Only after MIN_EXAMPLES photos for a slider does the
 * suggestion shift, and then only by the median of the recent examples (outliers beyond a robust spread are ignored),
 * pulled back towards "as suggested" while examples are few, and never beyond half or one and a half times Auto's own
 * change. Auto's quality gate still checks every leaned suggestion, so a leaning can never make a photo worse than the
 * gate allows. Reset forgets everything.
 */
import type { PhotoEdit } from './photoEdits';

/**
 * Per camera and subject kind (V3 edit learning, 30 Nov 2026): a sample may say which camera ("nikon|z 8", from
 * `styleCameraKey`) and which subject kind it came from. Asked with a scope, only that camera's samples count, and the
 * subject kind's own once there are MIN_EXAMPLES of them. Asked without one, every sample counts, as before.
 */
export interface StyleScope { camera?: string | null; kind?: string | null }

/** The camera key samples are kept under: "Nikon" + "Z 8" → "nikon|z 8" (pass names already normalised). */
export const styleCameraKey = (make: string, model: string) => `${make}|${model}`.toLowerCase().replace(/[^a-z0-9 .+\-/()|]/g, '').slice(0, 81);
const CAMERA_KEY = /^[a-z0-9 .+\-/()]{1,40}\|[a-z0-9 .+\-/()]{1,40}$/;
const KIND = /^[a-z-]{1,20}$/;

/** The global sliders a leaning may scale. Masks, looks, curves and detail tools are never touched. */
export const STYLE_KEYS = [
  'exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'warmth', 'tint', 'colour', 'vibrance', 'texture', 'clarity', 'dehaze',
] as const;
export type StyleKey = typeof STYLE_KEYS[number];

/** Photos needed for one slider before its suggestion shifts at all. */
export const MIN_EXAMPLES = 5;
/** Only the most recent examples per slider count, so a change of taste is followed. */
export const RECENT_EXAMPLES = 30;
/** The furthest a leaning may scale Auto's change, either way. */
export const MIN_MULTIPLIER = 0.5;
export const MAX_MULTIPLIER = 1.5;
/** Leanings closer to "as suggested" than this are not applied or mentioned. */
const NOTICEABLE = 0.05;
/** Changes Auto makes smaller than this are too small to learn a proportion from. */
const MIN_CHANGE = 0.02;

export type StyleOutcome = 'kept' | 'corrected' | 'undone';

export interface StyleSample {
  key: StyleKey;
  /** How much of Auto's own (un-leaned) change the person kept, 0 to 2. */
  kept: number;
  outcome: StyleOutcome;
  at: number;
  /** The camera it came from (`styleCameraKey`), when known. */
  camera?: string;
  /** The subject kind it came from (src/core/subjectKinds.ts), when known. */
  kind?: string;
  /**
   * A starting example from "Learn my style from my library" (src/core/styleCalibration.ts), not a real edit. Priors
   * count half as much as real edits, give way to them as they arrive, and can be removed on their own.
   */
  prior?: true;
}

/** How much one prior example counts, relative to a real edit. */
export const PRIOR_WEIGHT = 0.5;

export interface EditStyle {
  version: 1;
  samples: StyleSample[];
}

export const EMPTY_STYLE: EditStyle = { version: 1, samples: [] };

export interface Leaning {
  key: StyleKey;
  /** Auto's change for this slider is multiplied by this. Below 1: you usually use less. Above 1: more. */
  multiplier: number;
  /** Examples that counted (outliers left out). */
  examples: number;
  /** Examples left out as outliers. */
  outliers: number;
}

const isKey = (value: unknown): value is StyleKey => typeof value === 'string' && (STYLE_KEYS as readonly string[]).includes(value);
const num = (edit: Partial<PhotoEdit>, key: StyleKey) => {
  const value = edit[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Reads a stored style defensively: anything malformed is dropped rather than trusted. */
export function parseStyle(raw: unknown): EditStyle {
  if (!raw || typeof raw !== 'object' || (raw as EditStyle).version !== 1 || !Array.isArray((raw as EditStyle).samples)) return EMPTY_STYLE;
  const samples = (raw as EditStyle).samples.filter((sample): sample is StyleSample => Boolean(sample) && isKey(sample.key)
    && typeof sample.kept === 'number' && Number.isFinite(sample.kept) && sample.kept >= 0 && sample.kept <= 2
    && (sample.outcome === 'kept' || sample.outcome === 'corrected' || sample.outcome === 'undone')
    && typeof sample.at === 'number' && Number.isFinite(sample.at)
    && (sample.camera === undefined || (typeof sample.camera === 'string' && CAMERA_KEY.test(sample.camera)))
    && (sample.kind === undefined || (typeof sample.kind === 'string' && KIND.test(sample.kind)))
    && (sample.prior === undefined || sample.prior === true));
  return { version: 1, samples: trim(samples) };
}

function trim(samples: StyleSample[]): StyleSample[] {
  // Per slider and camera, so one camera's examples never push another's out (samples without a camera share one bucket).
  // Real edits first: library priors only fill the places real edits leave free.
  const counts = new Map<string, number>();
  const keep = new Set<number>();
  for (const priors of [false, true]) {
    for (let index = samples.length - 1; index >= 0; index -= 1) {
      const sample = samples[index];
      if (Boolean(sample.prior) !== priors) continue;
      const bucket = `${sample.key}:${sample.camera ?? ''}`;
      const count = counts.get(bucket) ?? 0;
      if (count >= RECENT_EXAMPLES) continue;
      counts.set(bucket, count + 1);
      keep.add(index);
    }
  }
  return samples.filter((_, index) => keep.has(index));
}

const weightOf = (sample: StyleSample) => (sample.prior ? PRIOR_WEIGHT : 1);

function weightedMedian(values: { value: number; weight: number }[]): number {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, v) => sum + v.weight, 0);
  let run = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    run += sorted[i].weight;
    if (run > total / 2) return sorted[i].value;
    if (run === total / 2) return (sorted[i].value + sorted[i + 1].value) / 2;
  }
  return sorted[sorted.length - 1]?.value ?? 1;
}

/** The learnt leaning for one slider, or null until there are enough consistent examples. */
export function leaningFor(style: EditStyle, key: StyleKey, scope?: StyleScope): Leaning | null {
  let pool = style.samples.filter((sample) => sample.key === key);
  if (scope?.camera) pool = pool.filter((sample) => sample.camera === scope.camera);
  if (scope?.kind) {
    const ofKind = pool.filter((sample) => sample.kind === scope.kind);
    if (ofKind.length >= MIN_EXAMPLES) pool = ofKind;
  }
  const values = pool.map((sample) => sample.kept);
  // Priors (library calibration) count PRIOR_WEIGHT each; with none, this is exactly the plain count and median.
  const weight = (list: StyleSample[]) => list.reduce((sum, sample) => sum + weightOf(sample), 0);
  if (weight(pool) < MIN_EXAMPLES) return null;
  // Outlier guard: drop examples far from the median, measured by the median absolute deviation (with a floor, so
  // a run of identical examples does not make every slightly different one an outlier).
  const centre = median(values);
  const spread = Math.max(median(values.map((value) => Math.abs(value - centre))), 0.1);
  const inliers = pool.filter((sample) => Math.abs(sample.kept - centre) <= 3 * spread);
  const effective = weight(inliers);
  if (effective < MIN_EXAMPLES) return null;
  // Pulled back towards "as suggested" while examples are few: 5 examples give half the measured leaning.
  const confidence = effective / (effective + MIN_EXAMPLES);
  const centreIn = weightedMedian(inliers.map((sample) => ({ value: sample.kept, weight: weightOf(sample) })));
  const multiplier = clamp(1 + (centreIn - 1) * confidence, MIN_MULTIPLIER, MAX_MULTIPLIER);
  if (Math.abs(multiplier - 1) < NOTICEABLE) return null;
  return { key, multiplier: Math.round(multiplier * 100) / 100, examples: inliers.length, outliers: values.length - inliers.length };
}

export function learnedLeanings(style: EditStyle, scope?: StyleScope): Leaning[] {
  return STYLE_KEYS.map((key) => leaningFor(style, key, scope)).filter((leaning): leaning is Leaning => leaning !== null);
}

/**
 * Auto's proposal leaned towards the person's style: each learnt slider's change from `base` is scaled. Sliders Auto
 * did not change stay as they are, and nothing else in the recipe is touched. Returns the proposal itself when no
 * leaning applies, so callers can compare by identity.
 */
export function leanProposal(base: PhotoEdit, proposal: PhotoEdit, leanings: readonly Leaning[]): { edit: PhotoEdit; applied: Leaning[] } {
  const applied: Leaning[] = [];
  let edit = proposal;
  for (const leaning of leanings) {
    const from = num(base, leaning.key);
    const change = num(proposal, leaning.key) - from;
    if (Math.abs(change) < MIN_CHANGE) continue;
    if (edit === proposal) edit = { ...proposal };
    (edit as unknown as Record<string, number>)[leaning.key] = Math.round((from + change * leaning.multiplier) * 1000) / 1000;
    applied.push(leaning);
  }
  return { edit, applied };
}

export interface AutoOutcome {
  /** The recipe before Auto. */
  base: PhotoEdit;
  /** The recipe Auto applied (possibly leaned). */
  applied: PhotoEdit;
  /** The recipe when the person moved on. */
  final: PhotoEdit;
  /** The multipliers in force when Auto applied it, so examples are measured against Auto's own change. */
  multipliers?: Partial<Record<StyleKey, number>>;
  at: number;
  /** Copied onto each sample (see StyleScope). */
  camera?: string;
  kind?: string;
}

/**
 * One example per slider Auto changed: how much of Auto's own change the person kept when they moved on.
 */
export function samplesFromOutcome(outcome: AutoOutcome): StyleSample[] {
  const changed = STYLE_KEYS.filter((key) => Math.abs(num(outcome.applied, key) - num(outcome.base, key)) >= MIN_CHANGE);
  if (!changed.length) return [];
  const undone = STYLE_KEYS.every((key) => Math.abs(num(outcome.final, key) - num(outcome.base, key)) < 1e-6);
  return changed.map((key) => {
    const from = num(outcome.base, key);
    const appliedChange = num(outcome.applied, key) - from;
    const multiplier = outcome.multipliers?.[key] ?? 1;
    const kept = clamp(((num(outcome.final, key) - from) / appliedChange) * multiplier, 0, 2);
    const same = Math.abs(num(outcome.final, key) - num(outcome.applied, key)) < 1e-6;
    const sample: StyleSample = { key, kept: Math.round(kept * 1000) / 1000, outcome: undone ? 'undone' : same ? 'kept' : 'corrected', at: outcome.at };
    if (outcome.camera && CAMERA_KEY.test(outcome.camera)) sample.camera = outcome.camera;
    if (outcome.kind && KIND.test(outcome.kind)) sample.kind = outcome.kind;
    return sample;
  });
}

export function recordOutcome(style: EditStyle, outcome: AutoOutcome): EditStyle {
  const samples = samplesFromOutcome(outcome);
  return samples.length ? { version: 1, samples: trim([...style.samples, ...samples]) } : style;
}

/** How many photos have taught the learner anything (distinct moments), for the plain-words summary. */
export function photosLearnedFrom(style: EditStyle): number {
  return new Set(style.samples.map((sample) => sample.at)).size;
}

/** Replace any earlier library-calibration examples with `priors` (each marked prior). Real edits are kept. */
export function seedPriors(style: EditStyle, priors: readonly StyleSample[]): EditStyle {
  const real = style.samples.filter((sample) => !sample.prior);
  const marked = priors.filter((sample) => isKey(sample.key)).map((sample) => ({ ...sample, prior: true as const }));
  return { version: 1, samples: trim([...marked, ...real]) };
}

/** Forget the library-calibration examples only; real edits stay. */
export function removePriors(style: EditStyle): EditStyle {
  return { version: 1, samples: style.samples.filter((sample) => !sample.prior) };
}

/** Photos the library calibration contributed (distinct moments among prior examples still kept). */
export function priorPhotos(style: EditStyle): number {
  return new Set(style.samples.filter((sample) => sample.prior).map((sample) => sample.at)).size;
}
