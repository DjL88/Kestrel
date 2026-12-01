/**
 * The subject mask, from every source that is there, and what follows from it: the background, the sky, and the box
 * the framing keeps whole. Pure maths, no DOM and no model: the provider (src/providers/sam2Mask.ts) runs SAM 2.1 and
 * hands its answer in; everything decided about that answer is decided here and unit-tested.
 *
 *  1. The prompt box (`fuseSubjectBox`): the detector box the camera's AF area falls in (the two agree on which subject),
 *     else the detector's best box, else the classical subject's box when it could be a subject, else a tap at the AF
 *     area. The detector's box is kept whole: an AF area covers only the part focused on (an eye, a head), so cutting the
 *     box down to it would cut the subject. A box the mask runs along (a wingtip cut off) is grown on that side and asked
 *     again (`grownPromptBox`).
 *  2. The mask (`refineSubjectMask`): SAM 2.1's best-rated candidate for that box, then our own classical steps: the
 *     largest piece touching the box (plus detached parts wholly inside it, such as a foot behind a thin perch), small
 *     holes filled, and the edge tied to the photo's own edges with the colour guided filter in a narrow band, so a
 *     feather edge follows the picture rather than the model's 256-cell grid. Confidence comes from the model's own
 *     predicted quality and from agreement with an independent source (the classical subject, or the AF area and the
 *     detector together). The model is never trusted alone for 'high'.
 *  3. Without SAM 2.1 (not installed, switched off, failed, or it sees no object) the classical subject is returned
 *     exactly as it is today.
 *  4. `backgroundAndSky`: the background is everything but the subject (with a small guard so the subject's halo is not
 *     edited as background); the sky is the part of that background joined to the top edge whose brightness, colour and
 *     smoothness match the top band's own range. Classical, no model.
 *  5. `framingSubject`: the subject's whole extent (thin wingtips and feet included) for v3Framing, which places it on a
 *     third and never cuts it.
 *
 * Never claims to know what the subject is, only where it is and how sure that is.
 */
import { chooseSamMask, type SamPrompt } from './efficientSam';
import { guidedFilterColour } from './guidedFilter';
import { LANDSCAPE_COVERAGE, MAX_COVERAGE, MIN_COVERAGE, subjectWeightsToGrid, type SubjectFound } from './classicalSubject';
import type { SubjectDetail, SubjectGrid } from './maskTypes';
import { sam2SeesNoObject, sam2Upsample, type Sam2Answer } from './sam2';
import { samMaskDetail } from './tapSelectMask';
import type { FrameSubject } from './v3Framing';

/** A box as fractions (0..1) of the picture. */
export interface FracBox { x: number; y: number; w: number; h: number }
export interface ScoredBox { box: FracBox; score: number }
export type Confidence = 'high' | 'medium' | 'low';
export type PromptSource = 'af-and-detector' | 'detector' | 'classical' | 'af-point';

/** Detector boxes below this score are not used as prompts (the same floor as subjectGuide's GUIDE_MIN_SCORE). */
export const PROMPT_MIN_SCORE = 0.35;
/** Room added round the prompt box on each side, as a share of its size: detectors often clip wingtips and tails. */
export const PROMPT_PADDING = 0.06;
/** Share of the AF area that must lie in a detector box for the two to agree. */
export const AF_AGREEMENT = 0.25;
/** SAM 2.1's predicted IoU for 'high' and 'medium' (the model's own estimate, not a measured accuracy). */
export const SAM_HIGH_SCORE = 0.88;
export const SAM_MEDIUM_SCORE = 0.75;
/** Agreement (IoU) with the classical subject that counts as corroboration, and below which the model is doubted. */
export const AGREE_IOU = 0.5;
export const DISAGREE_IOU = 0.2;
/** A SAM mask with less than this share inside the padded prompt box has grabbed the background. */
export const MIN_INSIDE_BOX = 0.85;
/** A detached piece wholly (this share) inside the box, at least PART_MIN of the main piece, is kept as a part. */
export const PART_INSIDE = 0.9;
export const PART_MIN = 0.005;
/** Enclosed holes smaller than this share of the subject are filled; larger ones are real gaps (sky between wing and body). */
export const HOLE_MAX = 0.05;
/** A classical box larger than this share of the frame is a landscape, not a subject: it is never a prompt. */
export const CLASSICAL_PROMPT_MAX_AREA = 0.5;
/** When the mask runs along a side of its prompt box for at least this share of that side, the box cut it: grow and ask again. */
export const BOX_CUT_SHARE = 0.015;
/** How far a cutting side is moved out, as a share of the box's size on that axis. */
export const BOX_GROWTH = 0.35;
/** Weight above which a pixel counts for the framing extent, so a thin wingtip or foot is never left outside the frame. */
export const FRAMING_FLOOR = 0.15;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A usable fraction box (clipped to the picture), or null. */
export function cleanBox(box: FracBox | null | undefined): FracBox | null {
  if (!box || ![box.x, box.y, box.w, box.h].every(finite) || box.w <= 0 || box.h <= 0) return null;
  if (box.x >= 0 && box.y >= 0 && box.x + box.w <= 1 && box.y + box.h <= 1) return { x: box.x, y: box.y, w: box.w, h: box.h };
  const x0 = clamp01(box.x), y0 = clamp01(box.y), x1 = clamp01(box.x + box.w), y1 = clamp01(box.y + box.h);
  return x1 - x0 > 1e-4 && y1 - y0 > 1e-4 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

const overlapArea = (a: FracBox, b: FracBox) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

export interface FusedBox { box: FracBox; source: PromptSource }

/**
 * Which box to prompt the mask model with. `afBox` is the camera's AF area (Nikon's subject or focus area, from the
 * file), `detections` the subject finder's boxes (RF-DETR, or the tandem), `classical` the classical subject.
 * The classical box is used only when it is plausibly a subject: not low confidence, not most of the frame, and holding
 * the camera's AF area when the file gives one. Otherwise, with an AF area, the prompt is a tap at its centre
 * ('af-point': where the photographer focused), answered as a first tap is (the whole subject there). Measured on owner
 * frames 30 Nov 2026: a classical box round only the bright parts of a dark bird, or round the whole frame, led SAM to
 * the wrong thing, while the AF area sat on the bird.
 */
export function fuseSubjectBox(input: { afBox?: FracBox | null; detections?: readonly ScoredBox[] | null;
  classical?: (Pick<SubjectFound, 'box'> & Partial<Pick<SubjectFound, 'confidence'>>) | null }): FusedBox | null {
  const af = cleanBox(input.afBox);
  const boxes = (input.detections ?? [])
    .map((d) => ({ box: cleanBox(d.box), score: d.score }))
    .filter((d): d is ScoredBox => d.box !== null && finite(d.score) && d.score >= PROMPT_MIN_SCORE);
  if (af && boxes.length) {
    let best: ScoredBox | null = null, bestValue = 0;
    for (const d of boxes) {
      const share = overlapArea(af, d.box) / (af.w * af.h);
      const value = share * d.score;
      if (share >= AF_AGREEMENT && value > bestValue) { best = d; bestValue = value; }
    }
    if (best) return { box: best.box, source: 'af-and-detector' };
  }
  if (boxes.length) return { box: boxes.reduce((a, b) => (b.score > a.score ? b : a)).box, source: 'detector' };
  const classical = cleanBox(input.classical?.box);
  const afCentre = af ? { x: af.x + af.w / 2, y: af.y + af.h / 2 } : null;
  const holdsAf = (b: FracBox) => !afCentre || (afCentre.x >= b.x && afCentre.x <= b.x + b.w && afCentre.y >= b.y && afCentre.y <= b.y + b.h);
  if (classical && input.classical?.confidence !== 'low' && classical.w * classical.h <= CLASSICAL_PROMPT_MAX_AREA && holdsAf(paddedBox(classical))) {
    return { box: classical, source: 'classical' };
  }
  return af ? { box: af, source: 'af-point' } : null;
}

/** The prompt box with room round it, clipped to the picture. */
export function paddedBox(box: FracBox, padding = PROMPT_PADDING): FracBox {
  const px = box.w * padding, py = box.h * padding;
  return cleanBox({ x: box.x - px, y: box.y - py, w: box.w + 2 * px, h: box.h + 2 * py }) ?? box;
}

/**
 * A padded box covering at least this share of the frame says little to SAM: measured on a CC0 airliner photographed
 * from below (box 0.85 x 0.95 of the frame), the box alone was answered with the sky (81% of the frame, rejected as low
 * confidence). With a point at the box's centre as well, SAM outlines the subject.
 */
export const LARGE_BOX_SHARE = 0.6;

/**
 * The SAM prompt (in mask pixels of a `w` x `h` mask) for a fused prompt: the padded box (with a point at its centre
 * when the box fills most of the frame), or a tap at the AF area's centre.
 */
export function samPromptFor(prompt: FusedBox, w: number, h: number): SamPrompt {
  const centre = { x: (prompt.box.x + prompt.box.w / 2) * w, y: (prompt.box.y + prompt.box.h / 2) * h, add: true };
  if (prompt.source === 'af-point') return { taps: [centre] };
  const padded = paddedBox(prompt.box);
  const box = boxInPixels(padded, w, h);
  return padded.w * padded.h >= LARGE_BOX_SHARE ? { box, taps: [centre] } : { box };
}

/**
 * The prompt box grown on each side the mask runs along (a wingtip or tail cut by a tight box), or null when the mask
 * sits inside its box. The provider asks the model once more with it. Never past the picture; an AF-point prompt has no box.
 */
export function grownPromptBox(prompt: FusedBox, weights: Float32Array, W: number, H: number): FusedBox | null {
  if (prompt.source === 'af-point') return null;
  const box = paddedBox(prompt.box);
  const x0 = Math.floor(box.x * W), y0 = Math.floor(box.y * H);
  const x1 = Math.min(W, Math.ceil((box.x + box.w) * W)) - 1, y1 = Math.min(H, Math.ceil((box.y + box.h) * H)) - 1;
  // Share of a side's length where the mask reaches the side (within a few pixels inside it: the model often stops just short).
  const depth = Math.max(3, Math.round(Math.max(W, H) / 128));
  const run = (fixed: number, from: number, to: number, vertical: boolean, inward: number) => {
    let hits = 0;
    for (let k = from; k <= to; k += 1) {
      for (let d = 0; d < depth; d += 1) {
        const x = vertical ? fixed + inward * d : k, y = vertical ? k : fixed + inward * d;
        if (x >= 0 && y >= 0 && x < W && y < H && weights[y * W + x] >= 0.5) { hits += 1; break; }
      }
    }
    return hits / Math.max(1, to - from + 1);
  };
  const grow = {
    left: x0 > 0 && run(x0, y0, y1, true, 1) >= BOX_CUT_SHARE, right: x1 < W - 1 && run(x1, y0, y1, true, -1) >= BOX_CUT_SHARE,
    top: y0 > 0 && run(y0, x0, x1, false, 1) >= BOX_CUT_SHARE, bottom: y1 < H - 1 && run(y1, x0, x1, false, -1) >= BOX_CUT_SHARE,
  };
  if (!grow.left && !grow.right && !grow.top && !grow.bottom) return null;
  const b = prompt.box, gx = b.w * BOX_GROWTH, gy = b.h * BOX_GROWTH;
  const nx0 = b.x - (grow.left ? gx : 0), ny0 = b.y - (grow.top ? gy : 0), nx1 = b.x + b.w + (grow.right ? gx : 0), ny1 = b.y + b.h + (grow.bottom ? gy : 0);
  const next = cleanBox({ x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 });
  return next ? { box: next, source: prompt.source } : null;
}

/** The prompt in mask pixels of a `w` x `h` mask, as SAM prompts take it (src/core/efficientSam.ts SamBox). */
export const boxInPixels = (box: FracBox, w: number, h: number) => ({ x: box.x * w, y: box.y * h, w: box.w * w, h: box.h * h });

// ------------------------------------------------------------------ the subject mask

export interface SubjectMaskResult {
  /** For createSubjectMask / the V3 subject layer. */
  grid: SubjectGrid;
  /** width x height, 0..1, soft edges. */
  weights: Float32Array;
  /** The fine outline over the subject's own rectangle, when the model drew it (null for the classical path). */
  detail: SubjectDetail | null;
  /** Where the subject is (weights at least 0.5), fractions of the picture. */
  box: FracBox;
  /** The subject's whole extent, thin parts included: what framing must never cut. */
  framingBox: FracBox;
  confidence: Confidence;
  coverage: number;
  /** 'sam2.1' when the model drew it; otherwise the classical method, unchanged. */
  method: 'sam2.1' | SubjectFound['method'];
  /** The prompt's source (SAM path only). */
  promptSource: PromptSource | null;
  /** SAM 2.1's predicted IoU for the chosen candidate (SAM path only). */
  score: number | null;
  /** IoU with the classical subject, when there was one (SAM path only). */
  agreement: number | null;
}

export interface RefineInput {
  /** The working picture SAM read (any size; about 1024 px on the long edge is expected). */
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  /** SAM 2.1's answer for `prompt` (readSam2Answer), or null when the model is off, missing or failed. */
  sam: Sam2Answer | null;
  prompt: FusedBox | null;
  /** The classical subject on the same picture, or null. */
  classical: SubjectFound | null;
  /** The camera's AF area: with a classical-box prompt, the camera agreeing is the independent second source. */
  afBox?: FracBox | null;
}

/** Today's classical result in the shared shape: identical grid, weights, box, confidence and method. */
export function classicalResult(found: SubjectFound | null, width: number, height: number): SubjectMaskResult | null {
  if (!found) return null;
  return {
    grid: found.grid, weights: found.weights, detail: null, box: found.box,
    framingBox: extent(found.weights, width, height, FRAMING_FLOOR) ?? found.box,
    confidence: found.confidence, coverage: found.coverage, method: found.method, promptSource: null, score: null, agreement: null,
  };
}

/**
 * The automatic subject mask. With a SAM 2.1 answer it is the model's mask refined by our own classical steps; with none,
 * or when the model's mask is unusable (no object, empty, spills out of the box), the classical subject unchanged.
 */
export function refineSubjectMask(input: RefineInput): SubjectMaskResult | null {
  const { rgba, width: W, height: H, sam, prompt, classical } = input;
  const fallback = () => classicalResult(classical, W, H);
  if (!sam || !prompt || sam2SeesNoObject(sam)) return fallback();
  if (!(Number.isInteger(W) && Number.isInteger(H) && W >= 8 && H >= 8) || rgba.length < W * H * 4) return fallback();
  const logits = sam2Upsample(sam.logits, sam.candidates, W, H);
  // A box prompt: the model's best-rated candidate. An AF-point prompt: the whole subject at that point, as a first tap.
  const tap = prompt.source === 'af-point' ? samPromptFor(prompt, W, H).taps![0] : null;
  const chosen = chooseSamMask(logits, sam.scores, W, H, tap);
  const box = prompt.source === 'af-point' ? prompt.box : paddedBox(prompt.box);
  const bx0 = Math.floor(box.x * W), by0 = Math.floor(box.y * H);
  const bx1 = Math.min(W, Math.ceil((box.x + box.w) * W)), by1 = Math.min(H, Math.ceil((box.y + box.h) * H));
  const inBox = (i: number) => { const x = i % W, y = (i - x) / W; return x >= bx0 && x < bx1 && y >= by0 && y < by1; };

  const kept = keepSubjectPieces(chosen.data, W, H, inBox, prompt.source !== 'af-point');
  if (!kept) return fallback();
  const filled = fillSmallHoles(kept, W, H, HOLE_MAX);
  const weights = refineEdge(filled, chosen.soft ?? null, rgba, W, H);

  let area = 0, inside = 0, sum = 0;
  for (let i = 0; i < W * H; i += 1) {
    sum += weights[i];
    if (weights[i] >= 0.5) { area += 1; if (inBox(i)) inside += 1; }
  }
  const coverage = sum / (W * H);
  const found = extent(weights, W, H, 0.5);
  if (!area || !found) return fallback();
  // An AF area is a point, not the subject's extent: the mask is not expected to lie inside it.
  const insideShare = prompt.source === 'af-point' ? 1 : inside / area;

  let agreement: number | null = null;
  if (classical && classical.weights.length === W * H) agreement = iou(weights, classical.weights);
  const af = cleanBox(input.afBox);
  const cameraAgrees = af ? weights[Math.min(H - 1, Math.floor((af.y + af.h / 2) * H)) * W + Math.min(W - 1, Math.floor((af.x + af.w / 2) * W))] >= 0.5 : false;
  // A classical result the size of a landscape (the whole sky, say) is no grounds to doubt the model.
  const classicalSays = classical && classical.coverage <= LANDSCAPE_COVERAGE ? classical.confidence : null;
  const confidence = samConfidenceFor(chosen.score, agreement, classicalSays, prompt.source, coverage, insideShare, cameraAgrees);

  // The fine outline from the refined weights (as tap-to-select stores its own), long edge up to the detail size.
  const soft = new Uint8Array(W * H), data = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i += 1) { soft[i] = Math.round(weights[i] * 255); data[i] = weights[i] >= 0.5 ? 1 : 0; }
  const detail = samMaskDetail({ w: W, h: H, data, soft, score: chosen.score, coverage });

  return {
    grid: subjectWeightsToGrid(weights, W, H), weights, detail, box: found,
    framingBox: extent(weights, W, H, FRAMING_FLOOR) ?? found,
    confidence, coverage, method: 'sam2.1', promptSource: prompt.source, score: chosen.score, agreement,
  };
}

/**
 * How far to trust a SAM mask. 'high' needs the model to be very sure AND an independent source to agree (the classical
 * subject, or the AF area and the detector together); the model alone is at most 'medium'. Strong disagreement with a
 * confident classical subject, a mask outside its box, or an implausible size lowers it.
 */
export function samConfidenceFor(score: number, agreement: number | null, classicalConfidence: Confidence | null, source: PromptSource,
  coverage: number, insideShare: number, cameraAgrees = false): Confidence {
  if (!finite(score) || coverage < MIN_COVERAGE || coverage > MAX_COVERAGE || insideShare < MIN_INSIDE_BOX) return 'low';
  // Agreement with the classical subject is independent only when the classical subject did not choose the prompt;
  // then the camera's AF area falling on the mask is the second source.
  const classicalAgrees = agreement !== null && agreement >= AGREE_IOU;
  const corroborated = source === 'af-and-detector' || (source === 'classical' ? cameraAgrees : classicalAgrees);
  const doubted = agreement !== null && agreement < DISAGREE_IOU && classicalConfidence !== null && classicalConfidence !== 'low';
  if (score >= SAM_HIGH_SCORE && corroborated && !doubted) return 'high';
  if (score >= SAM_MEDIUM_SCORE && !doubted) return 'medium';
  if (score >= SAM_HIGH_SCORE && doubted) return 'medium';
  return 'low';
}

/** IoU of two weight maps thresholded at 0.5. */
export function iou(a: Float32Array, b: Float32Array): number {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] >= 0.5, y = b[i] >= 0.5;
    if (x && y) both += 1;
    if (x || y) either += 1;
  }
  return either ? both / either : 0;
}

/** The bounding box (fractions) of weights at or above `floor`, or null when there are none. */
export function extent(weights: Float32Array, W: number, H: number, floor: number): FracBox | null {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (weights[y * W + x] >= floor) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0 / W, y: y0 / H, w: (x1 + 1 - x0) / W, h: (y1 + 1 - y0) / H };
}

/** 4-connected components of a binary map: a label per pixel (0 outside) and each component's size. */
export function components(mask: Uint8Array, W: number, H: number): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(W * H);
  const sizes = [0];
  const stack: number[] = [];
  for (let start = 0; start < W * H; start += 1) {
    if (!mask[start] || labels[start]) continue;
    const id = sizes.length;
    let size = 0;
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      size += 1;
      const x = i % W;
      if (x > 0 && mask[i - 1] && !labels[i - 1]) { labels[i - 1] = id; stack.push(i - 1); }
      if (x < W - 1 && mask[i + 1] && !labels[i + 1]) { labels[i + 1] = id; stack.push(i + 1); }
      if (i >= W && mask[i - W] && !labels[i - W]) { labels[i - W] = id; stack.push(i - W); }
      if (i < W * (H - 1) && mask[i + W] && !labels[i + W]) { labels[i + W] = id; stack.push(i + W); }
    }
    sizes.push(size);
  }
  return { labels, sizes };
}

/**
 * The largest piece that touches the box, plus detached pieces lying wholly inside the box that are not specks (a foot
 * seen past a perch, a wingtip behind a twig). Null when nothing touches the box.
 */
export function keepSubjectPieces(mask: Uint8Array, W: number, H: number, inBox: (i: number) => boolean, keepParts = true): Uint8Array | null {
  const { labels, sizes } = components(mask, W, H);
  const insideCount = new Array<number>(sizes.length).fill(0);
  for (let i = 0; i < W * H; i += 1) if (labels[i] && inBox(i)) insideCount[labels[i]] += 1;
  let main = 0;
  for (let id = 1; id < sizes.length; id += 1) if (insideCount[id] > 0 && (main === 0 || sizes[id] > sizes[main])) main = id;
  if (!main) return null;
  const keep = new Uint8Array(sizes.length);
  keep[main] = 1;
  for (let id = 1; id < sizes.length; id += 1) {
    if (keepParts && id !== main && insideCount[id] >= PART_INSIDE * sizes[id] && sizes[id] >= PART_MIN * sizes[main]) keep[id] = 1;
  }
  const out = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i += 1) if (labels[i] && keep[labels[i]]) out[i] = 1;
  return out;
}

/** Fill enclosed holes (background pieces that do not reach the picture's edge) smaller than `maxShare` of the subject. */
export function fillSmallHoles(mask: Uint8Array, W: number, H: number, maxShare: number): Uint8Array {
  let area = 0;
  for (let i = 0; i < mask.length; i += 1) area += mask[i];
  const inverse = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i += 1) inverse[i] = mask[i] ? 0 : 1;
  const { labels, sizes } = components(inverse, W, H);
  const touchesEdge = new Uint8Array(sizes.length);
  for (let x = 0; x < W; x += 1) { touchesEdge[labels[x]] = 1; touchesEdge[labels[(H - 1) * W + x]] = 1; }
  for (let y = 0; y < H; y += 1) { touchesEdge[labels[y * W]] = 1; touchesEdge[labels[y * W + W - 1]] = 1; }
  const out = Uint8Array.from(mask);
  for (let i = 0; i < W * H; i += 1) {
    const id = labels[i];
    if (id && !touchesEdge[id] && sizes[id] <= maxShare * area) out[i] = 1;
  }
  return out;
}

/** Grow (max) or shrink (min) a binary map by a square of radius r, separably. */
function morph(mask: Uint8Array, W: number, H: number, r: number, grow: boolean): Uint8Array {
  const pass = (src: Uint8Array, horizontal: boolean) => {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      let v = grow ? 0 : 1;
      for (let d = -r; d <= r; d += 1) {
        const xx = horizontal ? x + d : x, yy = horizontal ? y : y + d;
        const s = xx < 0 || yy < 0 || xx >= W || yy >= H ? (grow ? 0 : 1) : src[yy * W + xx];
        if (grow ? s : !s) { v = grow ? 1 : 0; break; }
      }
      out[y * W + x] = v;
    }
    return out;
  };
  return pass(pass(mask, true), false);
}

/** Edge band half-width in pixels for a picture this size: about 2 px at 1024 on the long edge. */
export const edgeBand = (W: number, H: number) => Math.max(2, Math.round(Math.max(W, H) / 512));

/**
 * Tie the mask's edge to the photo's (the colour guided filter), only in a narrow band round it: sure inside stays 1,
 * sure outside stays 0, so the refinement can move an edge but never punch a hole or start a halo. Inside the band the
 * model's own soft edge (when given) is the starting point.
 */
export function refineEdge(mask: Uint8Array, soft: Uint8Array | null, rgba: Uint8ClampedArray, W: number, H: number): Float32Array {
  const r = edgeBand(W, H);
  const inner = morph(mask, W, H, r, false), outer = morph(mask, W, H, r, true);
  const out = new Float32Array(W * H);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x;
    if (inner[i]) out[i] = 1;
    if (outer[i] && !inner[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return out;
  const pad = 2 * r;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const R = new Float32Array(cw * ch), G = new Float32Array(cw * ch), B = new Float32Array(cw * ch), init = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
    const i = (y0 + y) * W + x0 + x, j = y * cw + x, p = i * 4;
    R[j] = rgba[p] / 255; G[j] = rgba[p + 1] / 255; B[j] = rgba[p + 2] / 255;
    init[j] = inner[i] ? 1 : !outer[i] ? 0 : soft ? 0.5 * (soft[i] / 255) + 0.5 * mask[i] : mask[i];
  }
  const refined = guidedFilterColour([R, G, B], init, cw, ch, Math.max(2, r), 1e-3);
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
    const i = (y0 + y) * W + x0 + x;
    if (inner[i] || !outer[i]) continue;
    const v = refined ? refined[y * cw + x] : init[y * cw + x];
    out[i] = smoothstep(0.2, 0.8, v);
  }
  return out;
}

/** Box mean of radius r, separable, clipped at the borders. */
function boxBlur(values: Float32Array, W: number, H: number, r: number): Float32Array {
  const pass = (src: Float32Array, horizontal: boolean) => {
    const out = new Float32Array(W * H);
    const len = horizontal ? W : H, lines = horizontal ? H : W;
    for (let line = 0; line < lines; line += 1) {
      const at = (k: number) => (horizontal ? line * W + k : k * W + line);
      let sum = 0, n = 0;
      for (let k = 0; k <= Math.min(r, len - 1); k += 1) { sum += src[at(k)]; n += 1; }
      for (let k = 0; k < len; k += 1) {
        out[at(k)] = sum / n;
        const add = k + r + 1, drop = k - r;
        if (add < len) { sum += src[at(add)]; n += 1; }
        if (drop >= 0) { sum -= src[at(drop)]; n -= 1; }
      }
    }
    return out;
  };
  return pass(pass(values, true), false);
}

function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

// ------------------------------------------------------------------ background and sky

export interface BackgroundAndSky {
  /** Everything but the subject, 0..1, width x height, with a small guard round the subject. */
  background: Float32Array;
  /** The sky: background joined to the top edge in the top band's brightness, colour and smoothness. Null if none. */
  sky: Float32Array | null;
  skyShare: number;
  backgroundGrid: SubjectGrid;
  skyGrid: SubjectGrid | null;
}

/** Sky smaller than this share of the frame is not offered. */
export const MIN_SKY_SHARE = 0.03;

/**
 * The background and the sky, from the subject mask and the photo's own colours. Classical: the sky is the part of the
 * background connected to the top edge whose brightness and colour fall inside the range measured along the top band
 * (widened a little), and which is smooth (sky has little texture; trees and buildings do).
 */
export function backgroundAndSky(subject: Float32Array, rgba: Uint8ClampedArray, W: number, H: number): BackgroundAndSky | null {
  if (!(W >= 8 && H >= 8) || subject.length !== W * H || rgba.length < W * H * 4) return null;
  const guardRadius = edgeBand(W, H);
  const guard = morph(Uint8Array.from(subject, (v) => (v >= 0.25 ? 1 : 0)), W, H, guardRadius, true);
  // The guard fades over its own width, so the background's edge is soft rather than a step.
  const fade = boxBlur(Float32Array.from(guard), W, H, guardRadius);
  const background = new Float32Array(W * H);
  for (let i = 0; i < W * H; i += 1) background[i] = Math.min(1 - subject[i], 1 - fade[i]);
  // Luma and a simple chroma pair (blue minus red, green minus the mean), 0..1.
  const luma = new Float32Array(W * H), cb = new Float32Array(W * H), cg = new Float32Array(W * H);
  for (let i = 0; i < W * H; i += 1) {
    const r = rgba[i * 4] / 255, g = rgba[i * 4 + 1] / 255, b = rgba[i * 4 + 2] / 255;
    luma[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    cb[i] = b - r; cg[i] = g - (r + b) / 2;
  }
  const smooth = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
    const i = y * W + x;
    const gx = Math.abs(luma[i + 1] - luma[i - 1]), gy = Math.abs(luma[i + W] - luma[i - W]);
    smooth[i] = gx + gy < 0.05 ? 1 : 0;
  }
  // Seed: the top band's smooth background.
  const band = Math.max(2, Math.round(0.06 * H));
  const seed: number[] = [];
  for (let y = 1; y < band; y += 1) for (let x = 1; x < W - 1; x += 1) { const i = y * W + x; if (!guard[i] && smooth[i]) seed.push(i); }
  const empty = () => ({ background, sky: null, skyShare: 0, backgroundGrid: subjectWeightsToGrid(background, W, H), skyGrid: null });
  if (seed.length < 0.3 * (band - 1) * (W - 2)) return empty();
  const pct = (values: number[], q: number) => values[Math.min(values.length - 1, Math.max(0, Math.floor(q * (values.length - 1))))];
  const range = (plane: Float32Array, widen: number) => {
    const v = seed.map((i) => plane[i]).sort((a, b) => a - b);
    return [pct(v, 0.05) - widen, pct(v, 0.95) + widen] as const;
  };
  const [l0, l1] = range(luma, 0.08), [b0, b1] = range(cb, 0.05), [g0, g1] = range(cg, 0.04);
  const candidate = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i += 1) {
    candidate[i] = !guard[i] && luma[i] >= l0 && luma[i] <= l1 && cb[i] >= b0 && cb[i] <= b1 && cg[i] >= g0 && cg[i] <= g1 ? 1 : 0;
  }
  // A light closing so grain does not break the sky into pieces, then only the pieces joined to the top band.
  const closed = morph(morph(candidate, W, H, 1, true), W, H, 1, false);
  for (let i = 0; i < W * H; i += 1) if (guard[i]) closed[i] = 0;
  const { labels, sizes } = components(closed, W, H);
  const topLabel = new Uint8Array(sizes.length);
  for (const i of seed) if (labels[i]) topLabel[labels[i]] = 1;
  const sky = new Float32Array(W * H);
  let share = 0;
  for (let i = 0; i < W * H; i += 1) if (labels[i] && topLabel[labels[i]]) { sky[i] = background[i]; share += background[i]; }
  share /= W * H;
  if (share < MIN_SKY_SHARE) return empty();
  // A soft edge against the picture, as for the subject.
  const softSky = refineEdge(Uint8Array.from(sky, (v) => (v >= 0.5 ? 1 : 0)), null, rgba, W, H);
  for (let i = 0; i < W * H; i += 1) softSky[i] = Math.min(softSky[i], background[i]);
  return { background, sky: softSky, skyShare: share, backgroundGrid: subjectWeightsToGrid(background, W, H), skyGrid: subjectWeightsToGrid(softSky, W, H) };
}

// ------------------------------------------------------------------ framing

/**
 * The subject for v3Framing (frameOnSubject, frameShape): its whole extent, thin wingtips and feet included, so the
 * frame is placed round all of it. Low confidence is passed on as low, which v3Framing treats as no subject.
 */
export function framingSubject(result: Pick<SubjectMaskResult, 'framingBox' | 'confidence'> | null | undefined): FrameSubject | null {
  if (!result) return null;
  const box = cleanBox(result.framingBox);
  return box ? { box, confidence: result.confidence } : null;
}

// ------------------------------------------------------------------ an outline made earlier, at another size

/**
 * A subject outline kept on a coarse grid over the whole upright frame (0..255 per cell), as V3's background pipeline
 * stores SAM 2.1's refined mask (src/v3/engine/pipeline.ts MaskAlpha), with the confidence it was given there.
 */
export interface OutlineGrid {
  width: number;
  height: number;
  data: ArrayLike<number>;
  confidence?: Confidence;
}

/** Long edge of a kept outline grid: fine enough to re-tie its edge to the photo at the edit size, small to cache. */
export const OUTLINE_GRID_EDGE = 192;

/** A refined SAM result's weights as a kept outline grid (area-averaged), with its confidence. */
export function outlineGridFrom(result: Pick<SubjectMaskResult, 'weights' | 'confidence'>, W: number, H: number, edge = OUTLINE_GRID_EDGE): OutlineGrid {
  const scale = Math.min(1, edge / Math.max(W, H));
  const gw = Math.max(1, Math.round(W * scale)), gh = Math.max(1, Math.round(H * scale));
  const sum = new Float64Array(gw * gh), count = new Uint32Array(gw * gh);
  for (let y = 0; y < H; y += 1) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / H));
    for (let x = 0; x < W; x += 1) {
      const j = gy * gw + Math.min(gw - 1, Math.floor((x * gw) / W));
      sum[j] += result.weights[y * W + x];
      count[j] += 1;
    }
  }
  const data: number[] = new Array(gw * gh);
  for (let j = 0; j < gw * gh; j += 1) data[j] = Math.round(255 * (count[j] ? sum[j] / count[j] : 0));
  return { width: gw, height: gh, data, confidence: result.confidence };
}

/**
 * The subject from an outline made earlier (on the small preview) at the edit's own size: the outline is scaled up,
 * its pieces and holes cleaned as for a fresh SAM answer, and its edge tied to THIS picture with the colour guided
 * filter, so the edit's mask follows the photo, not the coarse grid. Its confidence is the one it was given, lowered to
 * 'low' when a confident classical subject here strongly disagrees. Anything unusable (wrong shape, empty, the size of a
 * landscape) gives the classical result unchanged.
 */
export function subjectFromOutline(outline: OutlineGrid | null | undefined, rgba: Uint8ClampedArray, W: number, H: number, classical: SubjectFound | null): SubjectMaskResult | null {
  const fallback = () => classicalResult(classical, W, H);
  if (!outline || !(outline.width >= 2 && outline.height >= 2) || outline.data.length !== outline.width * outline.height) return fallback();
  if (!(Number.isInteger(W) && Number.isInteger(H) && W >= 8 && H >= 8) || rgba.length < W * H * 4) return fallback();
  const { width: gw, height: gh, data: grid } = outline;
  const soft = new Uint8Array(W * H), mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    const fy = Math.max(0, Math.min(gh - 1, ((y + 0.5) * gh) / H - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x += 1) {
      const fx = Math.max(0, Math.min(gw - 1, ((x + 0.5) * gw) / W - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
      const top = grid[y0 * gw + x0] * (1 - tx) + grid[y0 * gw + x1] * tx;
      const bottom = grid[y1 * gw + x0] * (1 - tx) + grid[y1 * gw + x1] * tx;
      const v = top * (1 - ty) + bottom * ty;
      const i = y * W + x;
      soft[i] = Math.max(0, Math.min(255, Math.round(v)));
      mask[i] = v >= 127.5 ? 1 : 0;
    }
  }
  const everywhere = () => true;
  const kept = keepSubjectPieces(mask, W, H, everywhere, true);
  if (!kept) return fallback();
  const weights = refineEdge(fillSmallHoles(kept, W, H, HOLE_MAX), soft, rgba, W, H);
  let sum = 0;
  for (let i = 0; i < W * H; i += 1) sum += weights[i];
  const coverage = sum / (W * H);
  const found = extent(weights, W, H, 0.5);
  if (!found || coverage < MIN_COVERAGE || coverage > MAX_COVERAGE) return fallback();
  const agreement = classical && classical.weights.length === W * H ? iou(weights, classical.weights) : null;
  const classicalSure = classical && classical.coverage <= LANDSCAPE_COVERAGE && classical.confidence === 'high';
  const confidence: Confidence = agreement !== null && classicalSure && agreement < DISAGREE_IOU ? 'low' : outline.confidence ?? 'medium';
  return {
    grid: subjectWeightsToGrid(weights, W, H), weights, detail: null, box: found,
    framingBox: extent(weights, W, H, FRAMING_FLOOR) ?? found,
    confidence, coverage, method: 'sam2.1', promptSource: null, score: null, agreement,
  };
}
