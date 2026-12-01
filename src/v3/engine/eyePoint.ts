/**
 * Zoom to eye for V3, model-free: the eye finder (src/core/eyeFinder.ts, plain image analysis) run inside the subject
 * the edit worker already found on its 1,024 px analysis copy, and the point Zoom to eye centres on.
 *
 * It only moves the view. An eye here is "a small, round, dark spot that stands out inside the subject", never a claim
 * that the eye is sharp or in focus. With no subject, or one too unsure for local edits, no eye is looked for.
 */
import { findEye, lumaOf } from '../../core/eyeFinder';
import type { V3AutoResult, V3Box, V3EditStatus, V3Point, V3SubjectResult } from '../contract';

export type V3Eye = NonNullable<V3SubjectResult['eye']>;

/**
 * The likely eye inside this subject; null when it looked and none stood out; undefined when it did not look (no usable
 * subject, one too unsure for local edits, or damaged input), so "none found" is never said for a search that never ran.
 */
export function eyeInSubject(
  rgba: Uint8ClampedArray, width: number, height: number,
  subject: { weights: Float32Array; confidence: 'high' | 'medium' | 'low' } | null,
): V3Eye | null | undefined {
  if (!subject || subject.confidence === 'low') return undefined;
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4 || subject.weights.length !== width * height) return undefined;
  try {
    const eye = findEye({ luma: lumaOf(rgba, width, height), subject: subject.weights, width, height });
    return eye ? { x: eye.x, y: eye.y, confidence: eye.confidence } : null;
  } catch {
    return undefined;
  }
}


/**
 * Where Zoom to eye centres, and what is there (for the words that say so). The owner's rule (30 Nov 2026): "If no eye
 * is detected, fall back to subject, then center." So there are three steps and every outcome ends in one of them:
 * - the eye: 'eye' is a distinct eye ('likely'); 'possibleEye' is one with a rival or weak contrast, said as "check it";
 * - the subject: 'subject' means it looked inside the subject and found no eye; 'subjectNotLooked' means no eye was
 *   looked for there (a result from before eyes were looked for, or only a model pack's box);
 * - the centre of the frame: 'centre' means the analysis ran and found no eye or subject; 'centreStillLooking' and
 *   'centreNotLooked' mean the analysis has not finished, or never ran, so nothing is said to be missing.
 * The camera's focus box is not a step (it was in #2070; removed for the owner's rule, and could return if wanted).
 */
export type EyeZoomOn = 'eye' | 'possibleEye' | 'subject' | 'subjectNotLooked' | 'centre' | 'centreStillLooking' | 'centreNotLooked';
export interface EyeZoomTarget extends V3Point { on: EyeZoomOn }

const inside = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;
const centreOf = (box: V3Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const STILL_LOOKING: readonly V3EditStatus[] = ['queued', 'developing', 'editing'];

/**
 * The eye when one was found; else the subject's centre; else the centre of the frame. What the automatic edit found is
 * used only once it has landed (`auto`); before that, nothing is said to be missing. A classical subject the finder was
 * unsure of ('low': refused, or method 'none', core/classicalSubject.ts) is never used: the frame centre is.
 * `refined` is the best subject box the pipeline already gives (formats.ts `refinedSubject`: an outline or detector box
 * from an installed model pack when there is one, else a sure classical subject; never a 'low' one); it is preferred for
 * the centre, while whether an eye was looked for still comes from the classical subject the eye finder ran in.
 */
export function eyeZoomTarget(
  edit: { status: V3EditStatus; auto: Pick<V3AutoResult, 'subject'> | null } | null | undefined,
  refined: V3Box | null = null,
): EyeZoomTarget {
  const auto = edit?.auto;
  const subject = auto?.subject && auto.subject.confidence !== 'low' ? auto.subject : null;
  const eye = subject?.eye;
  if (eye && inside(eye.x) && inside(eye.y)) return { x: eye.x, y: eye.y, on: eye.confidence === 'likely' ? 'eye' : 'possibleEye' };
  const box = refined ?? subject?.box ?? null;
  if (box) return { ...centreOf(box), on: subject && eye === null ? 'subject' : 'subjectNotLooked' };
  if (auto) return { x: 0.5, y: 0.5, on: 'centre' };
  return { x: 0.5, y: 0.5, on: edit && STILL_LOOKING.includes(edit.status) ? 'centreStillLooking' : 'centreNotLooked' };
}
