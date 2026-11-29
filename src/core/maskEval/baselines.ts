import { approximateSubjectGrid } from '../approximateSubject';
import type { SyntheticScene } from './synthScenes';

/** An estimator turns a scene's pixels and coarse box into an alpha matte (0 to 1 per pixel, same size as the scene). */
export type MaskEstimator = (scene: SyntheticScene) => Float32Array;

/** Decode a recipe grid (one byte per cell) and bilinearly resample to width × height. */
export function gridToAlpha(grid: { w: number; h: number; data: string }, width: number, height: number): Float32Array {
  const bin = atob(grid.data);
  const cell = (x: number, y: number) => bin.charCodeAt(Math.min(grid.h - 1, Math.max(0, y)) * grid.w + Math.min(grid.w - 1, Math.max(0, x))) / 255;
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const fy = ((y + 0.5) / height) * grid.h - 0.5, y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = ((x + 0.5) / width) * grid.w - 0.5, x0 = Math.floor(fx), tx = fx - x0;
      out[y * width + x] = (cell(x0, y0) * (1 - tx) + cell(x0 + 1, y0) * tx) * (1 - ty) + (cell(x0, y0 + 1) * (1 - tx) + cell(x0 + 1, y0 + 1) * tx) * ty;
    }
  }
  return out;
}

/** The detector box alone, as a hard mask: what a user would get if a box were treated as a mask. */
export const hardBoxBaseline: MaskEstimator = (scene) => {
  const out = new Float32Array(scene.width * scene.height);
  const x0 = scene.box.x * scene.width, x1 = (scene.box.x + scene.box.w) * scene.width;
  const y0 = scene.box.y * scene.height, y1 = (scene.box.y + scene.box.h) * scene.height;
  for (let y = 0; y < scene.height; y += 1) for (let x = 0; x < scene.width; x += 1) out[y * scene.width + x] = x + 0.5 >= x0 && x + 0.5 <= x1 && y + 0.5 >= y0 && y + 0.5 <= y1 ? 1 : 0;
  return out;
};

/** The shipped fallback (PR #1964): a soft oval in the box, tapered where the box has little detail. Grid resolution, as stored. */
export const softOvalBaseline: MaskEstimator = (scene) => {
  const grid = approximateSubjectGrid(scene.box, scene.height / scene.width, { data: scene.rgba, width: scene.width, height: scene.height });
  return gridToAlpha(grid, scene.width, scene.height);
};
