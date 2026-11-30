/**
 * SAM 2.1 hiera-tiny (Meta, Apache-2.0 code and weights): the model's inputs and outputs as plain arrays, so the
 * provider (src/providers/sam2Mask.ts) only moves tensors and every decision is unit-tested here.
 *
 * The ONNX export (onnx-community/sam2.1-hiera-tiny-ONNX, the same checkpoint as facebook/sam2.1-hiera-tiny) reads:
 *   encoder  pixel_values [1, 3, 1024, 1024]: the photo stretched to a square, RGB 0..1, ImageNet mean and deviation.
 *            Out: image_embeddings.0 [1, 32, 256, 256], .1 [1, 64, 128, 128], .2 [1, 256, 64, 64].
 *   decoder  the three embeddings, input_points [1, 1, n, 2] (in the 1024 square), input_labels [1, 1, n] (int64:
 *            1 add, 0 remove, 2 and 3 a box's corners), input_boxes [1, 0, 4] (a box is sent as its two corners, which
 *            gives exactly the same answer as the box input, measured 30 Nov 2026).
 *            Out: iou_scores [1, 1, 3], pred_masks [1, 1, 3, 256, 256] (logits over the whole square),
 *            object_score_logits [1, 1, 1] (below 0: the model sees no object there).
 * Prompts reuse EfficientSAM's shapes (src/core/efficientSam.ts: taps and boxes in mask pixels), so tap-to-select keeps
 * the same interface whichever model answers.
 */
import { bestSamMask, chooseSamMask, samPoints, wholeSubjectTap, type SamMask, type SamPrompt } from './efficientSam';

export const SAM2_INPUT = 1024;
/** The decoder's masks are this many cells a side, over the whole (stretched) square. */
export const SAM2_LOW_RES = 256;
/** At most this many points per prompt (a box counts two). The newest taps are kept, as for EfficientSAM. */
export const SAM2_MAX_POINTS = 6;
const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;

/** The encoder's input from an RGBA picture already drawn at 1024 x 1024 (stretched, not letterboxed). */
export function sam2PixelValues(rgba: Uint8ClampedArray | Uint8Array, size = SAM2_INPUT): Float32Array {
  const plane = size * size;
  if (rgba.length < plane * 4) throw new RangeError('The picture is smaller than the model input.');
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) for (let c = 0; c < 3; c += 1) out[c * plane + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
  return out;
}

/**
 * The encoder's input straight from an RGBA picture of any size (stretched to the square, bilinear), with no canvas, so
 * a worker can prepare it. Averages over the source when shrinking by more than two, so fine detail does not alias.
 */
export function sam2PixelValuesFrom(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, size = SAM2_INPUT): Float32Array {
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0) || rgba.length < width * height * 4) {
    throw new RangeError('The picture has no valid size.');
  }
  const plane = size * size;
  const out = new Float32Array(3 * plane);
  const stepX = width / size, stepY = height / size;
  // Samples per output cell along each axis: 1 for enlarging, more for shrinking (a box of bilinear taps).
  const nx = Math.max(1, Math.round(stepX)), ny = Math.max(1, Math.round(stepY));
  const sample = (fx: number, fy: number, c: number) => {
    const x = Math.min(width - 1, Math.max(0, fx)), y = Math.min(height - 1, Math.max(0, fy));
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
    const tx = x - x0, ty = y - y0;
    const at = (xx: number, yy: number) => rgba[(yy * width + xx) * 4 + c];
    return (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
  };
  for (let oy = 0; oy < size; oy += 1) for (let ox = 0; ox < size; ox += 1) {
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) {
        sum += sample(ox * stepX + ((i + 0.5) * stepX) / nx - 0.5, oy * stepY + ((j + 0.5) * stepY) / ny - 0.5, c);
      }
      out[c * plane + oy * size + ox] = (sum / (nx * ny) / 255 - MEAN[c]) / STD[c];
    }
  }
  return out;
}

/** The encoder's input from a planar 0..1 RGB picture at 1024 x 1024 (EfficientSAM's `samInput`), normalised in place of a copy. */
export function sam2FromUnitPlanar(input: Float32Array, size = SAM2_INPUT): Float32Array {
  const plane = size * size;
  if (input.length !== 3 * plane) throw new RangeError('The picture is not the model input size.');
  const out = new Float32Array(input.length);
  for (let c = 0; c < 3; c += 1) for (let i = 0; i < plane; i += 1) out[c * plane + i] = (input[c * plane + i] - MEAN[c]) / STD[c];
  return out;
}

export interface Sam2Feeds {
  points: Float32Array;
  labels: BigInt64Array;
  count: number;
}

/**
 * The decoder's points and labels for one prompt given in mask pixels of a `size` mask, scaled into the 1024 square
 * (x and y separately: the encoder stretched the photo). Null when the prompt has nothing to go on.
 */
export function sam2Points(prompt: SamPrompt, size: { w: number; h: number }): Sam2Feeds | null {
  if (!(size.w > 0 && size.h > 0)) throw new RangeError('The mask has no size.');
  const base = samPoints(prompt);
  if (!base) return null;
  const sx = SAM2_INPUT / size.w, sy = SAM2_INPUT / size.h;
  const points = new Float32Array(base.count * 2);
  const labels = new BigInt64Array(base.count);
  for (let i = 0; i < base.count; i += 1) {
    points[i * 2] = Math.min(SAM2_INPUT, Math.max(0, base.coords[i * 2] * sx));
    points[i * 2 + 1] = Math.min(SAM2_INPUT, Math.max(0, base.coords[i * 2 + 1] * sy));
    labels[i] = BigInt(base.labels[i]);
  }
  return { points, labels, count: base.count };
}

/**
 * The decoder's candidate masks (logits, [candidates, 256, 256] over the stretched square) at `w` x `h` mask pixels,
 * bilinear, so the 0 threshold falls between cells rather than on a staircase. [candidates, h, w], the layout
 * `chooseSamMask` and `bestSamMask` read.
 */
export function sam2Upsample(lowRes: Float32Array, candidates: number, w: number, h: number, low = SAM2_LOW_RES): Float32Array {
  const plane = low * low;
  if (!(candidates > 0) || lowRes.length !== candidates * plane) throw new Error('The selection model returned an unexpected result.');
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) throw new RangeError('The mask has no size.');
  const out = new Float32Array(candidates * w * h);
  const xs = new Int32Array(w), xs1 = new Int32Array(w), tx = new Float32Array(w);
  for (let x = 0; x < w; x += 1) {
    const f = Math.min(low - 1, Math.max(0, ((x + 0.5) * low) / w - 0.5));
    xs[x] = Math.floor(f); xs1[x] = Math.min(low - 1, xs[x] + 1); tx[x] = f - xs[x];
  }
  for (let c = 0; c < candidates; c += 1) {
    const src = c * plane, dst = c * w * h;
    for (let y = 0; y < h; y += 1) {
      const f = Math.min(low - 1, Math.max(0, ((y + 0.5) * low) / h - 0.5));
      const y0 = Math.floor(f), y1 = Math.min(low - 1, y0 + 1), ty = f - y0;
      const r0 = src + y0 * low, r1 = src + y1 * low;
      for (let x = 0; x < w; x += 1) {
        const a = lowRes[r0 + xs[x]] * (1 - tx[x]) + lowRes[r0 + xs1[x]] * tx[x];
        const b = lowRes[r1 + xs[x]] * (1 - tx[x]) + lowRes[r1 + xs1[x]] * tx[x];
        out[dst + y * w + x] = a * (1 - ty) + b * ty;
      }
    }
  }
  return out;
}

/** The decoder's answer, checked: three candidates' logits, their predicted IoU, and whether it saw an object at all. */
export interface Sam2Answer { logits: Float32Array; scores: Float32Array; candidates: number; objectScore: number }

export function readSam2Answer(outputs: Record<string, { data: Float32Array; dims: readonly number[] } | undefined>): Sam2Answer {
  const masks = outputs.pred_masks, iou = outputs.iou_scores, object = outputs.object_score_logits;
  if (!masks || !iou) throw new Error('The selection model returned an unexpected result.');
  const candidates = iou.data.length;
  const dims = masks.dims;
  const low = dims[dims.length - 1];
  if (!candidates || dims[dims.length - 2] !== low || masks.data.length !== candidates * low * low || low !== SAM2_LOW_RES) {
    throw new Error('The selection model returned an unexpected result.');
  }
  const objectScore = object && object.data.length ? object.data[0] : Number.POSITIVE_INFINITY;
  return { logits: masks.data, scores: iou.data, candidates, objectScore };
}

/** The model itself says nothing is there (its object score is below zero). */
export const sam2SeesNoObject = (answer: Pick<Sam2Answer, 'objectScore'>): boolean => Number.isFinite(answer.objectScore) && answer.objectScore < 0;

/**
 * A tap-to-select mask from SAM 2.1's answer, at `size` mask pixels: a first tap takes the whole subject, later taps
 * refine it (the same choice as EfficientSAM, src/core/efficientSam.ts chooseSamMask). Null when the model sees nothing.
 */
export function sam2TapMask(answer: Sam2Answer, size: { w: number; h: number }, prompt: SamPrompt): SamMask | null {
  if (sam2SeesNoObject(answer)) return null;
  const logits = sam2Upsample(answer.logits, answer.candidates, size.w, size.h);
  return chooseSamMask(logits, answer.scores, size.w, size.h, wholeSubjectTap(prompt));
}

/** A box prompt's best-rated mask (for culling's masked sharpness), or null when the model sees nothing. */
export function sam2BoxMask(answer: Sam2Answer, size: { w: number; h: number }): SamMask | null {
  if (sam2SeesNoObject(answer)) return null;
  return bestSamMask(sam2Upsample(answer.logits, answer.candidates, size.w, size.h), answer.scores, size.w, size.h);
}
