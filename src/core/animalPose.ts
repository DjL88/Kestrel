/**
 * The pure half of the animal eyes pack (RTMPose-m trained on AP-10K, src/core/optionalModels.ts RTMPOSE_AP10K): the
 * square crop round a subject box, the input the model takes, the answer it gives (SimCC: one row of 512 bins per point
 * and axis) and the one eye Zoom to eye may use. No runtime, no canvas: the runner (src/providers/v3Models/rtmposeEyes.ts)
 * draws the crop and runs the model; everything it reads or decides is here, so it is unit-tested.
 *
 * Measured 1 Dec 2026 on CC0 Commons photos (scripts/v3/subject-photos.mjs; onnxruntime 1.29 CPU, the pinned file):
 * fox, red squirrel and roe deer eyes all landed on the eye, scoring 1.0 to 1.6 for the better eye; inside a bird's box
 * the eyes scored 0.13 to 0.42. Birds are not in AP-10K, so the caller never asks for one (`eyeModelSkip`), and an eye is
 * used only from `EYE_SCORE_MIN` up and only inside the subject's own box.
 */

/** The model's square input, in pixels. */
export const POSE_INPUT = 256;
/** SimCC bins per axis (the input times the split ratio, 2.0, of the published config). */
export const POSE_BINS = 512;
/** AP-10K's 17 points: 0 left eye, 1 right eye, 2 nose, 3 neck, 4 tail root, then the legs. */
export const POSE_POINTS = 17;
/** The box is grown by this much before the square crop, as the published top-down pipeline does. */
export const POSE_PADDING = 1.25;
/** The least score (the SimCC peak, the smaller of the two axes) for an eye Zoom to eye may use. */
export const EYE_SCORE_MIN = 0.7;
/** ImageNet mean and standard deviation, RGB, 0–255 (the published preprocessing). */
const MEAN = [123.675, 116.28, 103.53] as const;
const STD = [58.395, 57.12, 57.375] as const;

/** A box as fractions (0–1) of the upright picture. */
export interface FracBox { x: number; y: number; w: number; h: number }
/** The square the model reads, in pixels of the picture (it may reach past the edges: those parts are black). */
export interface PoseCrop { x: number; y: number; side: number }
/** One point as fractions of the picture, with the model's score for it. */
export interface PosePoint { x: number; y: number; score: number }
export interface ModelEye { x: number; y: number; score: number; side: 'left' | 'right' }

const finite = (box: FracBox | null | undefined): box is FracBox =>
  !!box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;

/** The square crop round a subject box (grown by POSE_PADDING, centred on it), or null for a bad box or picture. */
export function poseCrop(box: FracBox | null | undefined, width: number, height: number): PoseCrop | null {
  if (!finite(box) || !(width > 0 && height > 0)) return null;
  const side = Math.max(box.w * width, box.h * height) * POSE_PADDING;
  if (!(side >= 1)) return null;
  const cx = (box.x + box.w / 2) * width, cy = (box.y + box.h / 2) * height;
  return { x: cx - side / 2, y: cy - side / 2, side };
}

/** The model's input from the crop drawn at POSE_INPUT × POSE_INPUT (RGBA): planar RGB, normalised. */
export function poseInput(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const plane = POSE_INPUT * POSE_INPUT;
  if (rgba.length < plane * 4) throw new Error('The eye model needs a 256 × 256 picture.');
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i += 1) {
    for (let c = 0; c < 3; c += 1) out[c * plane + i] = (rgba[i * 4 + c] - MEAN[c]) / STD[c];
  }
  return out;
}

function peak(row: Float32Array | readonly number[], start: number, bins: number): { at: number; value: number } {
  let at = 0, value = -Infinity;
  for (let i = 0; i < bins; i += 1) {
    const v = row[start + i];
    if (v > value) { value = v; at = i; }
  }
  return { at, value };
}

/**
 * The points from the model's two SimCC outputs ([points × bins] each), as fractions of the picture. A point's place is
 * its peak bin over the split ratio; its score is the smaller of its two peaks (as the published decoder does). A
 * non-finite answer scores 0, so it is never used.
 */
export function decodeSimcc(simccX: Float32Array | readonly number[], simccY: Float32Array | readonly number[], crop: PoseCrop, width: number, height: number,
  points = POSE_POINTS, bins = POSE_BINS): PosePoint[] {
  if (simccX.length < points * bins || simccY.length < points * bins) throw new Error('The eye model returned an unexpected result.');
  const ratio = bins / POSE_INPUT;
  const out: PosePoint[] = [];
  for (let k = 0; k < points; k += 1) {
    const px = peak(simccX, k * bins, bins), py = peak(simccY, k * bins, bins);
    const score = Math.min(px.value, py.value);
    out.push({
      x: (crop.x + (px.at / ratio / POSE_INPUT) * crop.side) / width,
      y: (crop.y + (py.at / ratio / POSE_INPUT) * crop.side) / height,
      score: Number.isFinite(score) ? Math.max(0, score) : 0,
    });
  }
  return out;
}

const inBox = (p: { x: number; y: number }, box: FracBox) => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

/**
 * The eye Zoom to eye may use: the better-scored of the two eye points, only when it scores EYE_SCORE_MIN or more and
 * lies inside the subject's box (the region the model was asked about) and the frame. Null otherwise: no eye is
 * guessed, and the caller says so.
 */
export function eyeFromPose(points: readonly PosePoint[], region: FracBox, minScore = EYE_SCORE_MIN): ModelEye | null {
  const candidates = ([['left', points[0]], ['right', points[1]]] as const)
    .filter(([, p]) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.score >= minScore && inBox(p, region) && inBox(p, { x: 0, y: 0, w: 1, h: 1 }))
    .sort((a, b) => b[1].score - a[1].score);
  const best = candidates[0];
  return best ? { x: best[1].x, y: best[1].y, score: best[1].score, side: best[0] } : null;
}

/** Kinds the eye model is asked about: mammals, and a photo whose kind is not known. AP-10K has no birds. */
const MAMMAL_KINDS: ReadonlySet<string> = new Set(['mammal', 'animal', 'dog', 'cat', 'horse']);

/** Why the eye model is not asked about this photo: a bird, or a kind it does not cover; null: ask it. */
export function eyeModelSkip(kind: string | null | undefined): 'bird' | 'notMammal' | null {
  if (kind === null || kind === undefined) return null;
  if (kind === 'bird') return 'bird';
  return MAMMAL_KINDS.has(kind) ? null : 'notMammal';
}
