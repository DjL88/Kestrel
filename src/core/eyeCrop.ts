import { findEye, type EyeCandidate } from './eyeFinder';
import type { SubjectGrid } from './maskTypes';

/**
 * The eye search inside a crop of a picture, weighted by the subject's outline: pure, so the page and the subject steps
 * worker (src/providers/subjectStepsWorker.ts) run the same code. Used by Zoom to eye (src/providers/zoomTargets.ts).
 */

/** A box 0 to 1 across the whole picture (the same shape as eyeZoom.ts's PictureBox). */
export interface CropBox { x: number; y: number; width: number; height: number }

/** Subject weights (0 to 1) for a crop of the picture, `width` × `height` pixels, read from the whole-picture grid. */
export function cropWeights(grid: SubjectGrid, region: CropBox, width: number, height: number): Float32Array | null {
  const { w, h, data } = grid;
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && width > 0 && height > 0)) return null;
  let decoded: string;
  try { decoded = atob(data); } catch { return null; }
  if (decoded.length !== w * h) return null;
  const weights = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const gy = Math.min(h - 1, Math.max(0, Math.floor((region.y + ((y + 0.5) / height) * region.height) * h)));
    for (let x = 0; x < width; x += 1) {
      const gx = Math.min(w - 1, Math.max(0, Math.floor((region.x + ((x + 0.5) / width) * region.width) * w)));
      weights[y * width + x] = decoded.charCodeAt(gy * w + gx) / 255;
    }
  }
  return weights;
}

/**
 * The eye in a crop of the picture (its luminance, `width` × `height`), weighted by the subject's outline when there is
 * one: 0 to 1 across the crop, and whether the outline weighted it.
 */
export function eyeInCrop(luma: Float32Array, width: number, height: number, grid: SubjectGrid | null, region: CropBox): { eye: EyeCandidate | null; weighted: boolean } {
  const weights = grid ? cropWeights(grid, region, width, height) : null;
  return { eye: findEye({ luma, subject: weights, width, height }), weighted: weights !== null };
}
