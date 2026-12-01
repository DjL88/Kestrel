/**
 * The pipeline's answers for one photo (pipeline.ts PipelineResults) as the snapshot's `V3Found`: the label ids, the
 * kind the photo is grouped under, the species only when one was named, and the refined subject box. Pure.
 */
import type { V3Box, V3Found, V3Readiness } from '../contract';
import { kindOfLabels, kindTakesSpecies } from '../../core/subjectKinds';
import { MIN_SUBJECT_SCORE } from '../../core/subjectFusion';
import type { SubjectSeen } from '../../core/cullGrouping';
import type { MaskAlpha, PipelineResults } from './pipeline';

/** Cells at or above this (0..255) count as subject when the outline's extent is measured. */
const OUTLINE_FLOOR = 128;

/** The box round an outline's subject cells, as fractions of the frame; null when it has none. */
export function outlineExtent(alpha: Pick<MaskAlpha, 'width' | 'height' | 'data'> | null | undefined): V3Box | null {
  if (!alpha || !(alpha.width > 0 && alpha.height > 0) || alpha.data.length !== alpha.width * alpha.height) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < alpha.height; y += 1) {
    for (let x = 0; x < alpha.width; x += 1) {
      if (alpha.data[y * alpha.width + x] < OUTLINE_FLOOR) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return { x: x0 / alpha.width, y: y0 / alpha.height, w: (x1 + 1 - x0) / alpha.width, h: (y1 + 1 - y0) / alpha.height };
}

const usable = (box: V3Box | null | undefined): box is V3Box =>
  !!box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;

/** What the snapshot says the pipeline found; null while it has found nothing at all. */
export function foundFrom(results: PipelineResults | null | undefined): V3Found | null {
  if (!results) return null;
  const labels = (results.labels ?? []).map((l) => l.label).filter((l): l is string => typeof l === 'string' && l.length > 0);
  const kind = kindOfLabels(results.labels);
  const species = results.species && results.species !== 'unknown' && kindTakesSpecies(kind) ? { ...results.species } : null;
  let subject: V3Found['subject'] = null;
  const outlined = results.mask?.source === 'model' ? outlineExtent(results.mask.alpha) : null;
  if (usable(outlined)) {
    const confidence = results.mask?.alpha?.confidence ?? 'medium';
    subject = results.mask?.prompt === 'rough'
      ? { box: outlined, source: 'outline', confidence: confidence === 'high' ? 'medium' : confidence, prompt: 'rough-box' }
      : { box: outlined, source: 'outline', confidence };
  } else if (results.subject && usable(results.subject.box)) {
    const fused = results.subject;
    subject = fused.source === 'focus-point'
      ? { box: fused.box!, source: 'focus-point', confidence: 'low' }
      : { box: fused.box!, source: 'detector', confidence: fused.source === 'detector-at-focus' ? 'high' : 'medium' };
  }
  if (!labels.length && !species && !subject) return null;
  const places = new Set(Object.values(results.ranIn ?? {}));
  const analysedIn = places.size === 0 ? null : places.size > 1 ? 'both' as const : places.has('cloud') ? 'cloud' as const : 'device' as const;
  return { labels, kind, species, subject, ...(analysedIn ? { analysedIn } : {}) };
}

/**
 * Did the subject models find a subject in this photo, for the burst ranking (cullGrouping.ts `subjectSeen`)?
 *  - 'yes': the boxes model ran and a detection at MIN_SUBJECT_SCORE or above holds or overlaps the camera's focus box
 *    (subjectFusion.ts 'detector-at-focus'): where the photographer aimed, something is there.
 *  - 'no': the boxes model ran (on this device or in the cloud, or its cached answer) and found nothing: the fused subject
 *    is only the camera's focus box ('focus-point') or none. The focus box is where the camera aimed, not a subject:
 *    once the bird has flown it sits on the bare branch.
 *  - 'unknown': the model is off, not installed, refused, failed (classical) or has not finished; or it found something
 *    only away from the focus box, or with no focus box to compare ('detector'). A box elsewhere may be a bench, a boat or
 *    a person in the background, not the subject: it must not make a scene count as having its subject (which would mark
 *    every empty frame of a dragonfly or landscape scene "No subject found"), nor push this frame down. Never a guess.
 */
export function subjectSeenFrom(readiness: Pick<V3Readiness, 'subject'> | null | undefined, results: PipelineResults | null | undefined): SubjectSeen {
  if (!readiness || readiness.subject !== 'done' || !results?.subject) return 'unknown';
  const fused = results.subject;
  if (fused.source === 'detector-at-focus' && fused.agreesWithFocus === true && usable(fused.box) && fused.score >= MIN_SUBJECT_SCORE) return 'yes';
  if (fused.source === 'focus-point' || fused.source === 'none') return 'no';
  return 'unknown';
}

/** Two answers the same (so the snapshot only changes when something did). */
export function sameFound(a: V3Found | null | undefined, b: V3Found | null | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
