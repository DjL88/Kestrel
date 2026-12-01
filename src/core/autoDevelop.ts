import { DEFAULT_EDIT, type PhotoEdit } from './photoEdits';
import { createSubjectMask, framingKey, validMasks, MAX_MASKS, type LocalEdit, type Mask, type SubjectGrid } from './maskTypes';
import {
  naturalAuto, renderRecipePreview, scaleRecipe, sameRecipe, subjectWeights, DARK_LIFT_MAX_UNITS, EXPOSURE_EV_PER_UNIT,
  type NaturalAutoResult,
} from './naturalAuto';
import { planAuto, RANGES } from './unifiedAuto';
import { guardHighlights, CLIP_TOLERANCE, type GuardResult } from './autoHighlightGuard';
import { proposeSubjectAwareAuto } from './insightSubjectAuto';
import { superviseAutoRender } from './autoRenderSupervisor';
import { denoiseBudget } from './ownDenoise';
import { finishEdit, readMood, type MoodReading } from './autoFinish';
import type { SubjectFound } from './classicalSubject';

/**
 * InFlight V3: the one automatic edit. Pure maths, no learned model, no DOM.
 *
 * It composes the existing classical Auto pieces (Natural Auto's measurements, the highlight guard, the subject-aware
 * proposal, the staged plan and the render supervisor) and adds what the owner's own best edits of his Nikon RAWs
 * showed was missing (real-photo test, 29 Nov 2026):
 *  1. a dark or low-key subject is lifted decisively (his best edits: about +1.7 EV with Shadows +1), and the highlight
 *     guard keeps the bright parts safe;
 *  2. every exposure lift at ISO 800 or more brings InFlight's own camera-aware denoise with it, scaled to the ISO and
 *     the lift, plus extra grain reduction on the background when a trustworthy subject exists (the subject gets less);
 *  3. a frame that is already well exposed is left alone ("looks good"), rather than nudged;
 *  4. colour is nudged only by a little vibrance on a muted frame; saturation (`colour`) is never touched;
 *  5. a trustworthy (high or medium) subject can get a small subject-only lift or detail through a subject mask;
 *  6. the finished recipe is rendered and checked; an unsafe one falls back to a gentler one, then to the photo as shot;
 *  7. "Subject stands out" (owner, 1 Dec 2026): on a trusted subject in a frame that needed more than a finishing edit,
 *     the background is made a little darker (about -0.12 EV), kept only when its own render check passes.
 *
 * Everything works on a small analysis copy (at most 640 px long edge), so it is fast in a worker and every check runs
 * at a size the checks accept. The recipe is resolution-independent and exports at 16 bits (`master16Blocker`).
 */

/** The subject the edit is guided by: a classical one, or an outline (V3's optional SAM 2.1 pack) in the same shape. */
export type AutoSubject = Omit<SubjectFound, 'method'> & { method: SubjectFound['method'] | 'subject-outline' };

export interface AutoDevelopInput {
  rgba: Uint8ClampedArray; width: number; height: number; iso?: number; subject: AutoSubject | null;
  /** The camera's exposure compensation (EXIF ExposureBiasValue), when known: a dialled-in minus is a cue for a moody frame. */
  exposureBiasEv?: number;
}
export interface AutoDevelopResult {
  recipe: PhotoEdit; steps: { key: string; value?: number }[];
  verdict: 'improved' | 'looks-good' | 'left-as-shot'; reason: string | null;
  denoise: { global: number; background: number; subject: number };
}

/** Long edge of the analysis copy. 640 × 640 is exactly the render supervisor's limit. */
const ANALYSIS_EDGE = 640;
const MIN_EDGE = 16;
/** Denoise and the region pair follow the V2 naming in `denoiseRegions.ts`: `<id>-background` then `<id>`. */
const DENOISE_ID = 'auto-denoise';
const SUBJECT_ID = 'auto-subject';
/** The background made gently darker so a trusted subject stands out (autoParts.ts AUTO_SEPARATION_MASK). */
const SEPARATION_ID = 'auto-separation';
/** About -0.12 EV on the background: a separation, never a vignette or a cut-out look. */
const SEPARATION_EXPOSURE = -0.3;
/** A subject smaller than this is too uncertain to separate; one larger than this leaves too little background to matter. */
const SEPARATION_MIN_COVERAGE = 0.02;
const SEPARATION_MAX_COVERAGE = 0.6;
/** Where a decisive lift aims (perceptual 0..1). Mid-grey is about 0.46; a low-key subject stays a little under it. */
const LIFT_TARGET = 0.44;
const LOW_KEY_LIFT_TARGET = 0.4;
/** With nothing to guide it (no subject, no clear in-focus detail) a dark frame is lifted less far. */
const UNGUIDED_LIFT_TARGET = 0.38;
const UNGUIDED_LIFT_MAX_UNITS = 2.5;
/** Shares of the guarded lift tried in turn; each is staged (full, then half) and the strongest that passes is kept. */
const LIFT_LADDER = [1, 0.75, 0.3] as const;
/** A subject (or in-focus detail) darker than this gets the decisive lift. */
const DARK_SUBJECT = 0.3;
/** Denoise starts at this ISO when exposure is lifted. */
const DENOISE_ISO = 800;
/**
 * From this ISO, denoise is applied whether or not there is a lift. On the owner's Nikon Z 8 shoots (calibration run,
 * 30 Nov 2026) the RAW develop showed 2.8 to 4.4 times the camera JPEG's noise at ISO 1000 to 6400 on frames that needed
 * no tone change, and the 1024 px copy Auto sees is too small to read that noise from the picture itself, so the ISO
 * decides. Below ISO 800 a lift still brings denoise only at 800 and above.
 */
const HIGH_ISO = 800;
/** On a moody frame Shadows may open the darkest tones a little, never enough to flatten the mood. */
const MOODY_MAX_SHADOWS = 0.3;
/** On a moody frame a trusted, dim subject gets at most this local lift (exposure units, 0.4 EV each). */
const MOODY_SUBJECT_LIFT = 0.75;
/** Vibrance never goes above this: the owner's best edits add less colour than his middling ones. */
const MAX_VIBRANCE = 0.15;

/**
 * Every lift brings a highlight shoulder (`rolloff` in photoEdits.ts) sized to it: half its EV plus a little, so the
 * brightest tones the lift pushes past white are compressed into the top of the range instead of clipping. That is what
 * lets a dark frame be lifted fully without a bright sky capping the lift.
 */
const rolloffFor = (units: number) => clamp(Math.round((units * EXPOSURE_EV_PER_UNIT / 2 + 0.1) * 100) / 100, 0, 1);

/** The edit with the shoulder its lift needs (none without a lift). */
function withShoulder(edit: PhotoEdit): PhotoEdit {
  const out: PhotoEdit = { ...edit };
  const units = typeof edit.exposure === 'number' && Number.isFinite(edit.exposure) ? edit.exposure : 0;
  if (units > 0) out.rolloff = rolloffFor(units); else delete out.rolloff;
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const tenth = (v: number) => Math.round(v * 10) / 10;
const hundredth = (v: number) => Math.round(v * 100) / 100;
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const NO_DENOISE = { global: 0, background: 0, subject: 0 };
const LOOKS_GOOD = 'looks-good';

// ------------------------------------------------------------------ analysis copy

interface Small { pixels: Uint8ClampedArray; width: number; height: number }

/** Area-average downscale to at most ANALYSIS_EDGE on the long side (a copy is returned when already small). */
function shrink(rgba: Uint8ClampedArray, width: number, height: number): Small {
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(width, height));
  if (scale === 1) return { pixels: new Uint8ClampedArray(rgba), width, height };
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = y0; sy < y1; sy += 1) for (let sx = x0; sx < x1; sx += 1) {
        const i = (sy * width + sx) * 4;
        r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n += 1;
      }
      const o = (y * w + x) * 4;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n); out[o + 3] = 255;
    }
  }
  return { pixels: out, width: w, height: h };
}

/** Area-average a weight map of sw × sh to w × h. */
function shrinkWeights(weights: Float32Array, sw: number, sh: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * sh) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * sw) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / w));
      let sum = 0, n = 0;
      for (let sy = y0; sy < Math.min(sh, y1); sy += 1) for (let sx = x0; sx < Math.min(sw, x1); sx += 1) { sum += weights[sy * sw + sx]; n += 1; }
      out[y * w + x] = n ? clamp(sum / n, 0, 1) : 0;
    }
  }
  return out;
}

/**
 * The subject's soft weights at the analysis size. `SubjectFound.weights` is at the size the subject finder saw, which
 * may be smaller than this input (the finder works at ≤ 1024 px); that size is recovered from the aspect ratio. With no
 * usable weights, the coarse grid is decoded instead.
 */
function weightsAt(subject: AutoSubject, inputW: number, inputH: number, w: number, h: number): Float32Array | null {
  const weights = subject.weights;
  if (weights instanceof Float32Array && weights.length > 0 && weights.every((v) => Number.isFinite(v))) {
    let sw = 0, sh = 0;
    if (weights.length === inputW * inputH) { sw = inputW; sh = inputH; } else {
      const guessW = Math.round(Math.sqrt((weights.length * inputW) / inputH));
      for (const cw of [guessW - 1, guessW, guessW + 1]) if (cw > 0 && weights.length % cw === 0) { sw = cw; sh = weights.length / cw; break; }
    }
    if (sw > 0 && sh > 0 && Math.abs(sw / sh - inputW / inputH) < 0.05 * (inputW / inputH)) {
      return sw === w && sh === h ? Float32Array.from(weights, (v) => clamp(v, 0, 1)) : shrinkWeights(weights, sw, sh, w, h);
    }
  }
  return subjectWeights(subject.grid, w, h);
}

function validGrid(grid: SubjectGrid | undefined): grid is SubjectGrid {
  return !!grid && validMasks([createSubjectMask('probe', grid, framingKey(undefined), 'high')]);
}

// ------------------------------------------------------------------ denoise

/**
 * InFlight's own denoise slider (0..2) for an ISO, from `denoiseBudget` with no lift: 0.4 at ISO 800, 0.6 at ISO 3200,
 * 0.8 at ISO 6400. The lift is left out on purpose: the renderer (`ownDenoiseStrength` in noiseReduction.ts) already
 * raises the strength for the recipe's exposure lift, so counting it here too would run any decisive lift at full strength.
 */
function ownDenoiseFor(iso: number): number {
  return clamp(tenth(denoiseBudget(iso, 0) - 0.6), 0.3, 1.6);
}

/** Colour-noise reduction (the recipe's `denoise`, 0..2): 0.3 at ISO 800, 0.55 at 1600, 1.05 at 6400, at most 1.2. */
function chromaDenoiseFor(iso: number): number {
  return clamp(hundredth(0.3 + 0.25 * Math.log2(Math.max(1, iso / DENOISE_ISO))), 0.3, 1.2);
}

/** The denoise a recipe gets: from ISO 800, with or without a lift; null below. */
function denoiseFor(iso: number, lifted: boolean): { denoiseOwn: number; denoise: number } | null {
  if (!(iso >= HIGH_ISO || (lifted && iso >= DENOISE_ISO))) return null;
  return { denoiseOwn: ownDenoiseFor(iso), denoise: chromaDenoiseFor(iso) };
}

/**
 * A frame Auto would leave as it is, at high ISO: denoise only (own denoise and colour noise). It changes no tone or
 * colour, so no clipping or colour check applies; the own denoise carries its own detail guard.
 */
function denoiseOnly(iso: number, fallback: AutoDevelopResult): AutoDevelopResult {
  const dn = denoiseFor(iso, false);
  if (!dn) return fallback;
  const recipe: PhotoEdit = { ...DEFAULT_EDIT, ...dn };
  return { recipe, steps: stepsOf(recipe, null), verdict: 'improved', reason: null, denoise: denoiseOf(recipe) };
}

/** Extra grain reduction for the background (0..2); the subject keeps most of its fine texture. */
function backgroundDenoiseFor(iso: number, liftEv: number): { background: number; subject: number } {
  const background = clamp(tenth(0.3 + 0.2 * Math.log2(Math.max(1, iso / DENOISE_ISO)) + 0.15 * liftEv), 0.3, 1.2);
  return { background, subject: Math.max(0.1, tenth(background * 0.3)) };
}

// ------------------------------------------------------------------ reasons and steps

/** Reason keys (v3 i18n area) from the checks' plain sentences. Clipping is tested first ("colour-channel clipping" is clipping). */
function reasonKey(reason: string | null | undefined): string {
  const r = (reason ?? '').toLowerCase();
  if (/clip|highlight|white|crushed|shadow detail|black/.test(r)) return 'reasonWouldClip';
  if (/colour|hue|vivid|saturat/.test(r)) return 'reasonColourShift';
  if (/detail|texture|crunch|overshoot|grey|flatten|halo/.test(r)) return 'reasonWouldLoseDetail';
  return 'reasonNoSafeEdit';
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function stepsOf(recipe: PhotoEdit, guard: GuardResult | null): { key: string; value?: number }[] {
  const steps: { key: string; value?: number }[] = [];
  const exposure = num(recipe.exposure);
  if (exposure > 0) steps.push({ key: 'didLift', value: exposure });
  if (exposure < 0) steps.push({ key: 'didDarken', value: exposure });
  if (num(recipe.shadows) > 0) steps.push({ key: 'didShadows', value: num(recipe.shadows) });
  if (num(recipe.highlights) < 0 || num(recipe.whites) < 0) steps.push({ key: 'didHighlights', value: num(recipe.highlights) || num(recipe.whites) });
  if (num(recipe.contrast) !== 0) steps.push({ key: 'didContrast', value: num(recipe.contrast) });
  if (num(recipe.warmth) !== 0) steps.push({ key: 'didWarmth', value: num(recipe.warmth) });
  if (num(recipe.tint) !== 0) steps.push({ key: 'didTint', value: num(recipe.tint) });
  if (num(recipe.blacks) < 0 || num(recipe.whites) > 0) steps.push({ key: 'didBlacks', value: num(recipe.blacks) || num(recipe.whites) });
  if (num(recipe.vibrance) > 0) steps.push({ key: 'didVibrance', value: num(recipe.vibrance) });
  const subject = recipe.masks?.find((m) => m.id === SUBJECT_ID);
  if (subject && (num(subject.edit.exposure) > 0 || num(subject.edit.shadows) > 0)) {
    steps.push({ key: 'didSubjectLift', value: num(subject.edit.exposure) || num(subject.edit.shadows) });
  }
  if (subject && (num(subject.edit.sharpen) > 0 || num(subject.edit.texture) > 0 || num(subject.edit.clarity) > 0)) {
    steps.push({ key: 'didSubjectDetail', value: num(subject.edit.sharpen) || num(subject.edit.texture) || num(subject.edit.clarity) });
  }
  if (num(recipe.denoiseOwn) > 0) steps.push({ key: 'didDenoise', value: num(recipe.denoiseOwn) });
  const background = recipe.masks?.find((m) => m.id === `${DENOISE_ID}-background`);
  if (background) steps.push({ key: 'didBackgroundDenoise', value: num(background.edit.denoiseLuminance) });
  if (guard && guard.action !== 'none' && guard.action !== 'unsatisfied' && exposure > 0) steps.push({ key: 'didGuardHighlights' });
  if (!steps.length) steps.push({ key: 'didNothing' });
  return steps;
}

function denoiseOf(recipe: PhotoEdit) {
  const background = recipe.masks?.find((m) => m.id === `${DENOISE_ID}-background`);
  const subject = recipe.masks?.find((m) => m.id === DENOISE_ID);
  return { global: num(recipe.denoiseOwn), background: num(background?.edit.denoiseLuminance), subject: num(subject?.edit.denoiseLuminance) };
}

const asShot = (verdict: 'looks-good' | 'left-as-shot', reason: string | null): AutoDevelopResult => ({
  recipe: { ...DEFAULT_EDIT }, steps: [{ key: 'didNothing' }], verdict, reason, denoise: { ...NO_DENOISE },
});

/** Pure-white share (all channels ≥ 254), as the highlight guard counts it. */
function whiteShare(data: Uint8ClampedArray): number {
  let white = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] >= 254 && data[i + 1] >= 254 && data[i + 2] >= 254) white += 1;
  return white / Math.max(1, data.length / 4);
}

/**
 * Bright detail Auto must keep (owner, 1 Dec 2026: "my dipper Auto edit has highlights blown"). A lift with its highlight
 * shoulder leaves a white chest just under pure white, so the pure-white counts above never saw it wash out. Protected:
 * the subject's bright pixels when a subject is trusted; otherwise bright pixels with texture (a white chest, a gull's
 * head), not smooth bright areas such as sky, which the shoulder may roll off so a dark frame can still be lifted.
 * Already near-white pixels are not counted: they were lost before Auto.
 */
const BRIGHT_DETAIL = 170;
const NEAR_WHITE_MIN = 250;
const DETAIL_TEXTURE = 3;
/** At most this share of the protected detail may become near-white; fewer than MIN_PROTECTED pixels: nothing to judge. */
const DETAIL_WASH_TOLERANCE = 0.03;
const MIN_PROTECTED = 24;

const minOf = (d: Uint8ClampedArray, i: number) => Math.min(d[i], d[i + 1], d[i + 2]);
const maxOf = (d: Uint8ClampedArray, i: number) => Math.max(d[i], d[i + 1], d[i + 2]);

export function brightDetail(data: Uint8ClampedArray, width: number, height: number, weights: Float32Array | null): Uint8Array {
  const count = width * height;
  const out = new Uint8Array(count);
  const luma = new Float32Array(count);
  for (let p = 0; p < count; p += 1) { const i = p * 4; luma[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x, i = p * 4;
    if (maxOf(data, i) < BRIGHT_DETAIL || minOf(data, i) >= NEAR_WHITE_MIN) continue;
    if (weights) { if (weights[p] >= 0.5) out[p] = 1; continue; }
    // Texture: the spread of a 3 × 3 neighbourhood (edges of the frame are skipped).
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) continue;
    let lo = 255, hi = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) { const v = luma[p + dy * width + dx]; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi - lo >= DETAIL_TEXTURE * 2) out[p] = 1;
  }
  return out;
}

/** Share of the protected detail the edit turns near-white (null when there is too little detail to judge). */
export function detailWashed(before: Uint8ClampedArray, after: Uint8ClampedArray, protect: Uint8Array): number | null {
  let n = 0, washed = 0;
  for (let p = 0; p < protect.length; p += 1) {
    if (!protect[p]) continue;
    n += 1;
    if (minOf(after, p * 4) >= NEAR_WHITE_MIN && minOf(before, p * 4) < NEAR_WHITE_MIN) washed += 1;
  }
  return n >= MIN_PROTECTED ? washed / n : null;
}

// ------------------------------------------------------------------ the edit

/** Global tone proposal from Natural Auto, made decisive for dark subjects and quiet for well-exposed frames. */
function toneProposal(natural: NaturalAutoResult, iso: number, small: { pixels: Uint8ClampedArray; width: number; height: number }, mood: MoodReading): { proposal: PhotoEdit; wellExposed: boolean } {
  const { scene } = natural;
  const e = natural.edit;
  const proposal: PhotoEdit = { ...DEFAULT_EDIT };
  const median = scene.referenceMedian;
  const wellExposed = median >= RANGES.subjectMedian[0] && median <= 0.8 && scene.referenceP98 <= RANGES.highlightP98[1] &&
    (scene.frameMedian >= RANGES.frameMedianMin || natural.lowKey) && e.exposure <= 0.5 && e.exposure >= -0.3;
  // The small correct edit a basic editor makes (autoFinish.ts): black and white points, contrast on a flat frame, bright
  // detail pulled in, and a cast taken out only when a confident neutral patch shows it. Each step only past its threshold.
  const finish = finishEdit(small.pixels, small.width, small.height, { lowKey: natural.lowKey });
  // A frame dark on purpose (a storm sky over a lit subject, or the photographer's own minus EV) keeps its brightness:
  // no global lift, no white point and no colour change, only the black point and highlight corrections; any lift goes to the subject alone (autoDevelop step 3).
  if (mood.moody) {
    // The storm light's colour is part of the mood too: a grey storm sky is not a neutral patch to balance on.
    const { whites: _whites, contrast: _contrast, warmth: _warmth, tint: _tint, ...keep } = finish.edit;
    Object.assign(proposal, keep);
    if ((e.exposure ?? 0) < 0) proposal.exposure = e.exposure;
    if (e.shadows) proposal.shadows = Math.min(MOODY_MAX_SHADOWS, e.shadows);
    if (e.highlights) proposal.highlights = e.highlights;
    return { proposal, wellExposed };
  }
  if (wellExposed) {
    Object.assign(proposal, finish.edit);
    // Without a neutral patch, only a clear cast from Natural Auto's estimate; and the owner's slight darkening of a bright background.
    if (!finish.castCorrected && Math.abs(e.warmth ?? 0) >= 0.5) proposal.warmth = e.warmth;
    if (scene.kind === 'bright-background' && scene.brightSmooth >= 0.15 && median >= 0.5) proposal.exposure = -0.2;
    return { proposal, wellExposed };
  }
  proposal.exposure = e.exposure ?? 0;
  if (e.warmth) proposal.warmth = e.warmth;
  if (e.shadows) proposal.shadows = e.shadows;
  if (e.highlights) proposal.highlights = e.highlights;
  if (e.contrast) proposal.contrast = e.contrast;
  if (e.vibrance > 0) proposal.vibrance = Math.min(MAX_VIBRANCE, e.vibrance);
  // A confident neutral patch decides the colour over the whole-picture estimate. (No black point here: it would work
  // against the lift.)
  if (finish.castCorrected) {
    proposal.warmth = finish.edit.warmth ?? 0;
    if (finish.edit.tint) proposal.tint = finish.edit.tint;
  }
  // A decisive lift for a dark subject or dark in-focus detail (or a dim lit subject on a black scene). Not for a bright
  // background, where the subject mask does the lifting, and not for a subdued scene whose shadows measure as noise.
  // (Natural Auto also calls a clean dark frame "subdued" at ISO 1600+ only because of the ISO; here a denoise comes
  // with the lift, so such a frame is lifted.) A frame with nothing to guide it is lifted less far, and only when the
  // whole frame is dark; the render checks still decide.
  const guided = scene.reference !== 'frame' || natural.lowKey;
  const noisySubdued = scene.kind === 'subdued' && scene.shadowNoisy >= 0.3;
  // A subject whose lit side reads about right on a frame that is dark all round (the CC0 Canon still life pushed 2 EV
  // down: subject 0.34, frame 0.11) is underexposed as a whole, not low-key: the lift aims between the two.
  const litSubjectOnDarkFrame = scene.reference === 'subject' && !natural.lowKey && scene.frameMedian < 0.2 && median < LIFT_TARGET;
  const liftMedian = litSubjectOnDarkFrame ? (median + scene.frameMedian) / 2 : median;
  if (liftMedian > 0 && liftMedian < DARK_SUBJECT && scene.kind !== 'bright-background' && !noisySubdued &&
      (guided || scene.frameMedian < 0.2)) {
    const target = natural.lowKey ? LOW_KEY_LIFT_TARGET : guided ? LIFT_TARGET : UNGUIDED_LIFT_TARGET;
    const cap = guided ? DARK_LIFT_MAX_UNITS : UNGUIDED_LIFT_MAX_UNITS;
    const units = clamp(tenth(Math.log2(toLinear(target) / Math.max(toLinear(liftMedian), 1e-4)) / EXPOSURE_EV_PER_UNIT), 0, cap);
    proposal.exposure = Math.max(proposal.exposure, units);
    // Shadows open with it (the owner's best dark edits use about +1); gentler at high ISO, where denoise follows.
    const shadows = (liftMedian < 0.2 ? 1 : 0.6) * (iso >= 1600 ? 0.5 : 1);
    proposal.shadows = Math.max(proposal.shadows ?? 0, hundredth(shadows));
  }
  return { proposal: withShoulder(proposal), wellExposed };
}

export function autoDevelop(input: AutoDevelopInput): AutoDevelopResult {
  const { rgba, width, height } = input;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < MIN_EDGE || height < MIN_EDGE ||
      !(rgba instanceof Uint8ClampedArray) || rgba.length !== width * height * 4) {
    return asShot('left-as-shot', 'reasonNoSafeEdit');
  }
  const iso = Number.isFinite(input.iso) && (input.iso ?? 0) > 0 ? (input.iso as number) : 0;
  const small = shrink(rgba, width, height);
  if (small.width < MIN_EDGE || small.height < MIN_EDGE) return asShot('left-as-shot', 'reasonNoSafeEdit');
  const { pixels, width: w, height: h } = small;

  // A subject is trusted only at high or medium confidence with a well-formed grid. Otherwise: whole frame only.
  const given = input.subject;
  const found = given && given.confidence !== 'low' && given.method !== 'none' && validGrid(given.grid) ? given : null;
  const segmentation = found ? { grid: found.grid, confidence: found.confidence } : null;
  const weights = found ? weightsAt(found, width, height, w, h) : null;

  const natural = naturalAuto({ pixels, width: w, height: h, segmentation, iso: iso || null });
  const mood = readMood(pixels, w, h, weights, Number.isFinite(input.exposureBiasEv) ? input.exposureBiasEv : 0);
  const { proposal: tone, wellExposed } = toneProposal(natural, iso, small, mood);
  // Nothing proposed: "looks good" only when it measured well exposed; otherwise say plainly that no safe edit was found.
  // (A moody frame with a dim trusted subject goes on: its lift is local, in step 3.)
  const moodySubjectLift = mood.moody && !!found && natural.scene.referenceMedian > 0 && natural.scene.referenceMedian < LIFT_TARGET;
  if (sameRecipe(DEFAULT_EDIT, tone) && !moodySubjectLift) return denoiseOnly(iso, wellExposed || natural.lowKey ? asShot('looks-good', null) : asShot('left-as-shot', 'reasonNoSafeEdit'));

  // 1. Highlights stay safe: the guard pulls highlights and whites, moves lift into Shadows, or lifts less.
  let guard: GuardResult | null = null;
  let global = tone;
  if (num(tone.exposure) > 0) {
    guard = guardHighlights({ pixels, width: w, height: h, base: DEFAULT_EDIT, proposal: tone });
    global = withShoulder(guard.satisfied ? guard.edit : { ...guard.edit, exposure: 0, shadows: Math.min(num(guard.edit.shadows), 0.3) });
  }
  const wantedUnits = num(tone.exposure);
  const key = framingKey(undefined);
  const shot = renderRecipePreview(pixels, w, h, DEFAULT_EDIT);
  const shotWhite = whiteShare(shot);
  const protect = brightDetail(pixels, w, h, weights);
  let lastReason = '';

  interface Built { outcome: 'full' | 'gentler'; result: AutoDevelopResult }

  /**
   * The separation mask on a recipe that already passed: the trusted subject inverted (the background), a little
   * darker. Kept only when the subject is a sensible share of the frame, there is room for one more mask, and the
   * render check (no new clipping, no halo band, subject unharmed) passes against `passed` rendered as `passedRender`.
   */
  const separate = (passed: PhotoEdit, passedRender: Uint8ClampedArray): Pick<PhotoEdit, 'masks'> | null => {
    // A well-exposed frame gets only its minimal finishing edit (principle 3): no separation either.
    if (!found || wellExposed || found.coverage < SEPARATION_MIN_COVERAGE || found.coverage > SEPARATION_MAX_COVERAGE) return null;
    const masks = passed.masks ?? [];
    if (masks.length >= MAX_MASKS) return null;
    const background: Mask = { ...createSubjectMask(SEPARATION_ID, found.grid, key, found.confidence), invert: true, edit: { exposure: SEPARATION_EXPOSURE } };
    const next = [...masks, background];
    if (!validMasks(next)) return null;
    const withIt: PhotoEdit = { ...passed, masks: next };
    const rendered = renderRecipePreview(pixels, w, h, withIt);
    if (whiteShare(rendered) - whiteShare(passedRender) > 0) return null;
    const review = superviseAutoRender({ data: passedRender, width: w, height: h }, { data: rendered, width: w, height: h }, weights ? [weights] : [], { haloBand: true });
    return review.safe ? { masks: next } : null;
  };

  /** One step of the lift ladder: denoise for its lift, the subject mask, the staged plan, then the final render check. */
  const build = (levelled: PhotoEdit): Built | null => {
    const liftUnits = Math.max(0, num(levelled.exposure));
    const liftEv = liftUnits * EXPOSURE_EV_PER_UNIT;
    // 2. Denoise goes with every lift at ISO 800+: own denoise globally; with a trusted subject, extra grain reduction on
    // the background and less on the subject. The own (non-local means) denoise carries its own detail guard wherever it
    // renders (preview and 16-bit export) and is slow, so the tone checks are rendered without it; it joins the recipe
    // once the tone has passed.
    const base: PhotoEdit = { ...DEFAULT_EDIT };
    const masks: Mask[] = [];
    let own = 0;
    if (liftUnits > 0 && iso >= DENOISE_ISO) {
      own = ownDenoiseFor(iso);
      if (found) {
        const { background, subject } = backgroundDenoiseFor(iso, liftEv);
        const back = createSubjectMask(`${DENOISE_ID}-background`, found.grid, key, found.confidence);
        const front = createSubjectMask(DENOISE_ID, found.grid, key, found.confidence);
        masks.push({ ...back, invert: true, edit: { denoiseLuminance: background } }, { ...front, edit: { denoiseLuminance: subject } });
      }
    }
    if (masks.length) base.masks = masks;

    // The proposal sits on top of the background-denoise base, so the checks judge the tone, not the denoise.
    let proposal: PhotoEdit = { ...base, ...levelled };
    // The own denoise is too slow to render at every check, but checking a lift without any denoise makes the lifted
    // noise look like crunch ("the out-of-focus background would look crunchier") and held lifts at a third of what was
    // needed. So the checks render the lift with the quick luminance filter standing in for it, at the own denoise's
    // strength; the final recipe carries the own denoise instead (it is the stronger of the two on noise).
    if (own > 0) proposal.denoiseLuminance = Math.max(num(proposal.denoiseLuminance), own);
    if (masks.length) proposal.masks = [...masks];
    else delete proposal.masks;

    // 3. A small subject-only lift or detail, only on a trusted subject (the subject-aware proposal checks the mask again).
    // The lift the highlight guard held back is NOT pushed into the subject mask: a feathered mask lifted that way lit a
    // wide band round the subject (a halo on the CC0 Fuji roof, edit plan item 3). The highlight shoulder now lets the
    // global lift go further instead.
    if (found && (proposal.masks?.length ?? 0) < MAX_MASKS) {
      const extra: LocalEdit = { ...(natural.subjectEdit ?? {}) };
      if (iso >= 1600) delete extra.sharpen;
      // A moody frame keeps its brightness, so a dim trusted subject is lifted on its own instead (the halo and subject
      // checks below still decide).
      if (moodySubjectLift) {
        extra.exposure = Math.max(num(extra.exposure), hundredth(Math.min(MOODY_SUBJECT_LIFT,
          Math.log2(toLinear(LIFT_TARGET) / Math.max(toLinear(natural.scene.referenceMedian), 1e-4)) / EXPOSURE_EV_PER_UNIT)));
      }
      const subjectProposal = proposeSubjectAwareAuto({
        pixels, width: w, height: h, edit: proposal, subjectKind: 'wildlife', segmentation, framingKey: key, maskId: SUBJECT_ID, extra,
      });
      if (subjectProposal.usedMask) {
        proposal = {
          ...subjectProposal.edit,
          masks: subjectProposal.edit.masks?.map((m) => m.id !== SUBJECT_ID ? m : {
            ...m, edit: { ...m.edit, ...(num(extra.exposure) > num(m.edit.exposure) ? { exposure: extra.exposure } : {}) },
          }),
        };
      } else if (Object.keys(extra).length && found.coverage >= 0.003 && found.coverage <= 0.8) {
        proposal = { ...proposal, masks: [...(proposal.masks ?? []), { ...createSubjectMask(SUBJECT_ID, found.grid, key, found.confidence), edit: extra }] };
      }
    }

    // 4. The staged plan: full, then half strength, each rendered and checked.
    const plan = planAuto({ pixels, width: w, height: h, base, proposal, natural, segmentation, protectedKeys: ['exposure'], gate: { crunchAgainstLift: true } });
    if (plan.verdict.kind === 'looks-good') { lastReason ||= LOOKS_GOOD; return null; }
    if (plan.verdict.kind === 'cannot-improve-safely') { lastReason = plan.verdict.reason; return null; }

    // 5. Final check of the whole recipe: no new clipping against the photo as shot, and the render supervisor (detail,
    // halos, subject clipping and texture) against the base. Unsafe: gentler, then nothing from this step.
    const baseRender = base.masks ? renderRecipePreview(pixels, w, h, base) : shot;
    for (const factor of [1, 0.5]) {
      const tidy = finalise(factor === 1 ? plan.proposal : scaleRecipe(base, plan.proposal, factor));
      if (!tidy) { lastReason = 'invalid'; continue; }
      const after = renderRecipePreview(pixels, w, h, tidy);
      if (whiteShare(after) - shotWhite > CLIP_TOLERANCE) { lastReason = 'The edit would clip highlights'; continue; }
      if ((detailWashed(shot, after, protect) ?? 0) > DETAIL_WASH_TOLERANCE) { lastReason = 'The edit would wash out bright detail (highlights)'; continue; }
      const review = superviseAutoRender({ data: baseRender, width: w, height: h }, { data: after, width: w, height: h }, weights ? [weights] : [], { haloBand: true });
      if (!review.safe) { lastReason = review.reason; continue; }
      if (sameRecipe(DEFAULT_EDIT, tidy)) { lastReason ||= LOOKS_GOOD; return null; }
      // 6. Subject stands out (owner, 1 Dec 2026): on a trusted subject, the background is made gently darker. It is a
      // separate check against the edit that has just passed, so a separation that fails is simply left out and never
      // costs the lift or the colour anything.
      const separated = separate(tidy, after);
      if (separated) Object.assign(tidy, separated);
      // Denoise joins once the tone has passed: with the final lift from ISO 800, and from ISO 1600 in any case.
      const dn = denoiseFor(iso, num(tidy.exposure) > 0);
      if (dn) Object.assign(tidy, dn);
      if (own > 0 && dn) delete tidy.denoiseLuminance;
      const outcome = factor === 1 && plan.verdict.outcome === 'full' ? 'full' : 'gentler';
      return { outcome, result: { recipe: tidy, steps: stepsOf(tidy, guard), verdict: 'improved', reason: null, denoise: denoiseOf(tidy) } };
    }
    return null;
  };

  // A lift is tried whole, then a little less, then much less: a lift that blows a lit edge at +2 EV can still be right at
  // +1.5 EV, where the plan's own half step alone would jump straight to half. The strongest step that passes is kept.
  let gentler: Built | null = null;
  for (const share of num(global.exposure) > 0 ? LIFT_LADDER : [1]) {
    const built = build(share === 1 ? global : liftShare(global, share));
    if (built?.outcome === 'full') return built.result;
    // A gentler result of the whole lift (half of it) is stronger than the next step's own gentler result.
    if (built && !gentler) gentler = built;
    if (gentler && share !== 1) return gentler.result;
  }
  // A well-exposed frame whose finishing edit only passed at half strength: the black point and contrast are what most
  // often push a subject's colours too far, and halving everything also halves a cast correction. So the edit without
  // them is tried at full strength first (the CC0 Pentax DNG: its blue-green cast is then corrected fully).
  if (wellExposed && (num(global.blacks) < 0 || num(global.contrast) > 0)) {
    const { blacks: _blacks, contrast: _contrast, ...withoutPoints } = global;
    const built = sameRecipe(DEFAULT_EDIT, withoutPoints) ? null : build(withoutPoints);
    if (built?.outcome === 'full') return built.result;
    if (built && !gentler) gentler = built;
  }
  if (gentler) return gentler.result;
  if (lastReason === LOOKS_GOOD) return denoiseOnly(iso, asShot('looks-good', null));
  return denoiseOnly(iso, asShot('left-as-shot', guard && !guard.satisfied && wantedUnits > 0 && !lastReason ? 'reasonWouldClip' : reasonKey(lastReason)));
}

/** The tone with only part of its lift (exposure and Shadows); everything else unchanged. */
function liftShare(edit: PhotoEdit, share: number): PhotoEdit {
  const out: PhotoEdit = { ...edit, exposure: tenth(num(edit.exposure) * share) };
  if (num(edit.shadows) > 0) {
    const shadows = hundredth(num(edit.shadows) * share);
    if (shadows >= 0.1) out.shadows = shadows; else delete out.shadows;
  }
  return withShoulder(out);
}

/**
 * The recipe as stored: only keys the 16-bit export accepts, no zero noise, never saturation or a learned result, masks
 * valid (else dropped). Returns null if anything is not a finite number.
 */
function finalise(edit: PhotoEdit): PhotoEdit | null {
  const out: PhotoEdit = { ...DEFAULT_EDIT };
  for (const k of ['exposure', 'rolloff', 'warmth', 'tint', 'shadows', 'highlights', 'whites', 'blacks', 'contrast', 'vibrance', 'denoise', 'denoiseLuminance', 'denoiseOwn'] as const) {
    const v = edit[k];
    if (v === undefined || v === 0) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    out[k] = hundredth(v);
  }
  if (out.vibrance !== undefined) out.vibrance = Math.min(MAX_VIBRANCE, out.vibrance);
  if (out.denoiseOwn !== undefined) out.denoiseOwn = clamp(out.denoiseOwn, 0, 2);
  if (out.rolloff !== undefined) out.rolloff = clamp(out.rolloff, 0, 1);
  if (out.denoise !== undefined) out.denoise = clamp(out.denoise, 0, 2);
  const masks = (edit.masks ?? []).map((m) => ({
    ...m, edit: Object.fromEntries(Object.entries(m.edit).filter(([, v]) => typeof v === 'number' && v !== 0)) as LocalEdit,
  })).filter((m) => Object.keys(m.edit).length > 0).slice(0, MAX_MASKS);
  // A denoise pair must stay whole, background first (denoiseRegions.ts), or neither is kept.
  const hasBack = masks.some((m) => m.id === `${DENOISE_ID}-background`), hasFront = masks.some((m) => m.id === DENOISE_ID);
  const kept = hasBack !== hasFront ? masks.filter((m) => m.id !== DENOISE_ID && m.id !== `${DENOISE_ID}-background`) : masks;
  if (kept.length && validMasks(kept)) out.masks = kept;
  return out;
}

/**
 * The recipe at a chosen strength, 0..1: 0 is exactly DEFAULT_EDIT (the photo as shot), 1 is the automatic recipe.
 * Every number, global and on Auto's masks, is blended from its neutral value (0; absent means neutral).
 */
export function recipeAtStrength(auto: PhotoEdit, strength: number): PhotoEdit {
  const s = Number.isFinite(strength) ? clamp(strength, 0, 1) : 0;
  if (s <= 0) return { ...DEFAULT_EDIT };
  if (s >= 1) return { ...auto, ...(auto.masks ? { masks: auto.masks.map((m) => ({ ...m, edit: { ...m.edit } })) } : {}) };
  const out: PhotoEdit = { ...auto };
  const record = out as unknown as Record<string, unknown>;
  const neutral = DEFAULT_EDIT as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(auto)) {
    // A develop input (highlightRecovery.ts), on or off: blending it would develop the photo again at every strength.
    if (typeof v !== 'number' || k === 'recoveryEv') continue;
    const from = typeof neutral[k] === 'number' ? (neutral[k] as number) : 0;
    record[k] = hundredth(from + (v - from) * s);
  }
  if (auto.masks) {
    out.masks = auto.masks.map((m) => ({
      ...m, edit: Object.fromEntries(Object.entries(m.edit).map(([k, v]) => [k, hundredth((v ?? 0) * s)])) as LocalEdit,
    }));
  }
  return out;
}
