/**
 * The pipeline's answers for one photo (pipeline.ts PipelineResults) as the snapshot's `V3Found`: the label ids, the
 * kind the photo is grouped under, the species only when one was named, and the refined subject box. Pure.
 */
import type { V3Box, V3Found } from '../contract';
import { kindOfLabels, kindTakesSpecies } from '../../core/subjectKinds';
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

/** Two answers the same (so the snapshot only changes when something did). */
export function sameFound(a: V3Found | null | undefined, b: V3Found | null | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
