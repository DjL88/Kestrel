import { lumaOf } from './eyeFinder';
import { guidedFilter, resampleMap } from './guidedFilter';
import type { SubjectGrid } from './maskTypes';
import { assessSubject, encodeValues, normaliseMap, toGrid, type SubjectAssessment } from './subjectModel';
import { standInSubjectMap } from './subjectStandIn';

/**
 * The pure arithmetic of the subject outline, one function per step, so the same code runs in a worker
 * (src/providers/subjectStepsWorker.ts, the app) or on the page (where a worker cannot start). Nothing here draws or
 * reads a canvas: the page reads the pixels exactly as it always has and hands them over, so the masks are the same
 * wherever the arithmetic runs. Each step is the code that used to run inline in src/providers/subjectDetector.ts.
 */

/** TEST DOUBLE's map (src/core/subjectStandIn.ts), stretched to 0..1 as the real network's map is. */
export function standInMapStep(rgba: Uint8ClampedArray, size: number): Float32Array {
  return normaliseMap(standInSubjectMap(rgba, size));
}

/** The outline as a recipe grid of w × h cells, and how clear the subject is. */
export function outlineStep(map: Float32Array, size: number, w: number, h: number, maxCoverage?: number): { grid: SubjectGrid; assessment: SubjectAssessment } {
  return { grid: toGrid(map, size, w, h), assessment: assessSubject(map, maxCoverage) };
}

/**
 * The fine outline of a w × h cut-out (its RGBA pixels at that size), refined against the cut-out's own brightness so
 * the edge follows feathers and fur rather than the model's `size`-pixel view.
 */
export function detailStep(map: Float32Array, size: number, rgba: Uint8ClampedArray, w: number, h: number): SubjectGrid {
  const guide = lumaOf(rgba, w, h);
  const coarse = resampleMap(map, size, w, h);
  // A window of about one model pixel: enough to move the edge onto the photo's edge, not enough to invent shapes.
  const radius = Math.max(2, Math.round(Math.max(w, h) / size * 2));
  const refined = guidedFilter(guide, coarse, w, h, radius, 1e-3) ?? coarse;
  return encodeValues(refined, w, h);
}
