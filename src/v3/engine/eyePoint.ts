/**
 * Zoom to eye for V3, model-free: the eye finder (src/core/eyeFinder.ts, plain image analysis) run on the edit worker's
 * 1,024 px analysis copy, inside the best subject region there is, and the point Zoom to eye centres on.
 *
 * It only moves the view. An eye here is "a small, round, dark spot that stands out inside the subject", never a claim
 * that the eye is sharp or in focus.
 *
 * Owner, 1 Dec 2026 (Nikon Z5 II, a dipper on a rock by a mossy bank): "Zoom to eye is taking me to a random grassy
 * area". Measured on public-domain dipper, robin, heron and fox photos: the classical subject was a broad sharp region
 * (rock, water, snow) covering 40% or more of the frame, and the eye finder then took a dark spot on the rock. So the eye
 * is looked for only inside a region that is the animal (in this order: the SAM 2.1 outline, a model detector's box, the
 * area round the camera's AF point, a compact classical subject), and only a distinct ('likely') eye is used. Otherwise
 * Zoom to eye says no eye was found and centres on that subject, never on a guess.
 */
import { findEye, lumaOf } from '../../core/eyeFinder';
import type { V3AutoResult, V3Box, V3EditStatus, V3Found, V3Point, V3SubjectResult } from '../contract';

export type V3Eye = NonNullable<V3SubjectResult['eye']>;
export type EyeRegion = NonNullable<V3Eye['within']>;

/** A classical subject is trusted to hold the eye search only when it is compact (a broad sharp region is not an animal). */
export const COMPACT_SUBJECT_AREA = 0.25;
export const COMPACT_SUBJECT_COVERAGE = 0.25;
/** The area round the AF point searched for an eye: the AF box grown this many times, at least this share of the long edge. */
const FOCUS_GROW = 2.5;
const FOCUS_LEAST = 0.08;
/** A detector's box is widened a little, so an eye at its very edge still has its ring inside. */
const DETECTOR_PAD = 0.05;

const finiteBox = (box: V3Box | null | undefined): box is V3Box =>
  !!box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;

/** A classical subject compact enough to be the animal rather than a sharp stretch of rock, water or grass. */
export function compactSubject(subject: { box: V3Box; coverage: number; confidence: 'high' | 'medium' | 'low' } | null | undefined): boolean {
  if (!subject || subject.confidence === 'low' || !finiteBox(subject.box)) return false;
  return subject.box.w * subject.box.h <= COMPACT_SUBJECT_AREA && Number.isFinite(subject.coverage) && subject.coverage <= COMPACT_SUBJECT_COVERAGE;
}

/** The area round the AF box that is searched for an eye (fractions of the upright picture), clipped to the frame. */
export function focusSearchBox(focus: V3Box, aspect: number): V3Box {
  const longEdgeShare = (share: number, axis: 'x' | 'y') => (aspect >= 1 ? (axis === 'x' ? share : share * aspect) : (axis === 'y' ? share : share / aspect));
  const w = Math.max(focus.w * FOCUS_GROW, longEdgeShare(FOCUS_LEAST, 'x'));
  const h = Math.max(focus.h * FOCUS_GROW, longEdgeShare(FOCUS_LEAST, 'y'));
  const cx = focus.x + focus.w / 2, cy = focus.y + focus.h / 2;
  const x0 = Math.max(0, cx - w / 2), y0 = Math.max(0, cy - h / 2);
  return { x: x0, y: y0, w: Math.min(1, cx + w / 2) - x0, h: Math.min(1, cy + h / 2) - y0 };
}

function boxWeights(box: V3Box, width: number, height: number, pad = 0): Float32Array {
  const weights = new Float32Array(width * height);
  const x0 = Math.max(0, Math.floor((box.x - pad * box.w) * width)), x1 = Math.min(width, Math.ceil((box.x + box.w * (1 + pad)) * width));
  const y0 = Math.max(0, Math.floor((box.y - pad * box.h) * height)), y1 = Math.min(height, Math.ceil((box.y + box.h * (1 + pad)) * height));
  for (let y = y0; y < y1; y += 1) weights.fill(1, y * width + x0, y * width + x1);
  return weights;
}

export interface EyeSearchSubject {
  weights: Float32Array;
  box: V3Box;
  confidence: 'high' | 'medium' | 'low';
  coverage: number;
  method: string;
}

/** What else is known about where the subject is, beyond the subject the worker found. */
export interface EyeSearchHints {
  /** A model detector's box from the background pipeline (V3Found subject, source 'detector'); never the AF point. */
  detectorBox?: V3Box | null;
  /** The camera's AF area, upright. */
  focusBox?: V3Box | null;
}

/**
 * Where the eye is looked for, best first: the SAM 2.1 outline (the subject the worker used, when it came from the
 * outline), a model detector's box, the area round the AF point, a compact classical subject. Null: no region that is
 * known to be the animal, so no eye is looked for.
 */
export function eyeSearchRegion(
  subject: EyeSearchSubject | null, hints: EyeSearchHints, width: number, height: number,
): { weights: Float32Array; within: EyeRegion } | null {
  if (subject && subject.method === 'subject-outline' && subject.confidence !== 'low' && subject.weights.length === width * height) {
    return { weights: subject.weights, within: 'outline' };
  }
  if (finiteBox(hints.detectorBox)) return { weights: boxWeights(hints.detectorBox, width, height, DETECTOR_PAD), within: 'detector' };
  if (finiteBox(hints.focusBox)) return { weights: boxWeights(focusSearchBox(hints.focusBox, width / height), width, height), within: 'focus' };
  if (subject && compactSubject(subject) && subject.weights.length === width * height) return { weights: subject.weights, within: 'subject' };
  return null;
}

/**
 * The likely eye; null when it looked and none stood out clearly; undefined when it did not look (no region known to be
 * the animal, or damaged input), so "none found" is never said for a search that never ran. A 'possible' eye (a rival
 * spot nearly as eye-like, or weak contrast) is not used: on real photos it was more often a stone than an eye.
 */
export function eyeInSubject(
  rgba: Uint8ClampedArray, width: number, height: number, subject: EyeSearchSubject | null, hints: EyeSearchHints = {},
): V3Eye | null | undefined {
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4) return undefined;
  if (subject && subject.weights.length !== width * height) return undefined;
  const region = eyeSearchRegion(subject, hints, width, height);
  if (!region) return undefined;
  try {
    const eye = findEye({ luma: lumaOf(rgba, width, height), subject: region.weights, width, height });
    return eye && eye.confidence === 'likely' ? { x: eye.x, y: eye.y, confidence: 'likely', within: region.within } : null;
  } catch {
    return undefined;
  }
}

/**
 * Where Zoom to eye centres, and what is there (for the words that say so). 'eye' is a distinct eye found inside a region
 * known to be the animal. 'subject' means it looked there and found none; 'subjectNotLooked' means no eye was looked for
 * in that subject. 'focus' and 'middle' mean the analysis ran and found no subject it can trust; the 'StillLooking' and
 * 'NotLooked' forms mean the analysis has not finished, or never ran, so nothing is missing.
 */
export type EyeZoomOn =
  | 'eye' | 'subject' | 'subjectNotLooked'
  | 'focus' | 'middle' | 'focusStillLooking' | 'middleStillLooking' | 'focusNotLooked' | 'middleNotLooked';
export interface EyeZoomTarget extends V3Point { on: EyeZoomOn }

const inside = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;
const centreOf = (box: V3Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const STILL_LOOKING: readonly V3EditStatus[] = ['queued', 'developing', 'editing'];
const REGIONS: readonly EyeRegion[] = ['outline', 'detector', 'focus', 'subject'];

/**
 * The subject box Zoom to eye may centre on, best first: the outline's box, a model detector's box, the AF point, a
 * compact classical subject. A broad classical "sharp region" is not used: it is as often the bank behind the bird.
 */
export function trustedSubjectBox(
  auto: Pick<V3AutoResult, 'subject'> | null | undefined, found: Pick<V3Found, 'subject'> | null | undefined, focusBox: V3Box | null | undefined,
): { box: V3Box; from: 'outline' | 'detector' | 'focus' | 'subject' } | null {
  const subject = auto?.subject ?? null;
  const model = found?.subject && found.subject.confidence !== 'low' && finiteBox(found.subject.box) ? found.subject : null;
  if (subject && subject.method === 'subject-outline' && subject.confidence !== 'low' && finiteBox(subject.box)) return { box: subject.box, from: 'outline' };
  if (model?.source === 'outline') return { box: model.box, from: 'outline' };
  if (model?.source === 'detector') return { box: model.box, from: 'detector' };
  if (finiteBox(focusBox)) return { box: focusBox, from: 'focus' };
  if (subject && compactSubject(subject)) return { box: subject.box, from: 'subject' };
  return null;
}

/**
 * The eye when a distinct one was found inside a region known to be the animal; else that subject's centre; else the
 * camera's focus box; else the middle. What the automatic edit found is used only once it has landed (`auto`); before
 * that, nothing is said to be missing. An eye from before regions were recorded (no `within`), or a 'possible' one, is
 * not used.
 */
export function eyeZoomTarget(
  edit: { status: V3EditStatus; auto: Pick<V3AutoResult, 'subject'> | null } | null | undefined,
  focusBox: V3Box | null | undefined,
  found: Pick<V3Found, 'subject'> | null = null,
): EyeZoomTarget {
  const auto = edit?.auto;
  const eye = auto?.subject?.eye;
  if (eye && eye.confidence === 'likely' && eye.within && REGIONS.includes(eye.within) && inside(eye.x) && inside(eye.y)) {
    return { x: eye.x, y: eye.y, on: 'eye' };
  }
  const trusted = trustedSubjectBox(auto, found, focusBox);
  // Looked (null), or a stale/possible eye that is not used: either way no eye is offered. Not looked: undefined.
  const looked = eye !== undefined;
  if (trusted && trusted.from !== 'focus') return { ...centreOf(trusted.box), on: looked ? 'subject' : 'subjectNotLooked' };
  const still = auto ? '' : edit && STILL_LOOKING.includes(edit.status) ? 'StillLooking' : 'NotLooked';
  if (finiteBox(focusBox)) return { ...centreOf(focusBox), on: `focus${still}` };
  return { x: 0.5, y: 0.5, on: `middle${still}` };
}
