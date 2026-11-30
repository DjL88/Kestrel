/**
 * Zoom to eye for V3, model-free: the eye finder (src/core/eyeFinder.ts, plain image analysis) run inside the subject
 * the edit worker already found on its 1,024 px analysis copy, and the point Zoom to eye centres on.
 *
 * It only moves the view. An eye here is "a small, round, dark spot that stands out inside the subject", never a claim
 * that the eye is sharp or in focus. With no subject, or one too unsure for local edits, no eye is looked for.
 */
import { findEye, lumaOf } from '../../core/eyeFinder';
import type { V3Box, V3Point, V3SubjectResult } from '../contract';

export type V3Eye = NonNullable<V3SubjectResult['eye']>;

/** The likely eye inside this subject, or null (none stood out, no usable subject, or damaged input). */
export function eyeInSubject(
  rgba: Uint8ClampedArray, width: number, height: number,
  subject: { weights: Float32Array; confidence: 'high' | 'medium' | 'low' } | null,
): V3Eye | null {
  if (!subject || subject.confidence === 'low') return null;
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4 || subject.weights.length !== width * height) return null;
  try {
    const eye = findEye({ luma: lumaOf(rgba, width, height), subject: subject.weights, width, height });
    return eye ? { x: eye.x, y: eye.y, confidence: eye.confidence } : null;
  } catch {
    return null;
  }
}

/** Where Zoom to eye centres, and what is there (for the words that say so). */
export interface EyeZoomTarget extends V3Point { on: 'eye' | 'subject' | 'focus' | 'middle' }

const inside = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;
const centreOf = (box: V3Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** The eye when one was found; else the subject's centre; else the camera's focus box; else the middle. */
export function eyeZoomTarget(subject: V3SubjectResult | null | undefined, focusBox: V3Box | null | undefined): EyeZoomTarget {
  const eye = subject?.eye;
  if (eye && inside(eye.x) && inside(eye.y)) return { x: eye.x, y: eye.y, on: 'eye' };
  if (subject) return { ...centreOf(subject.box), on: 'subject' };
  if (focusBox) return { ...centreOf(focusBox), on: 'focus' };
  return { x: 0.5, y: 0.5, on: 'middle' };
}
