import { assertModelAllowed } from '../core/featureSwitches';
import { createOffThreadSession, type OffThreadSession } from './offThreadSession';
import { sha256Hex } from '../core/sha256';
import { assertSubjectActive, boundedSubjectGuide } from '../core/subjectCancellation';
import { friendlyToolError } from '../core/toolErrors';
import { bundledModelUrl } from './bundledModelAssets';
import { installedModel } from './modelUpdater';
import { SUBJECT_MODEL, detailSizeFor, gridSizeFor, readSubjectMap, preprocess, type SubjectAssessment } from '../core/subjectModel';
import type { SubjectDetail, SubjectGrid } from '../core/maskTypes';
import { guideRegion, guidedGridSize, maskAgreesWithDetection } from '../core/subjectGuide';
import { SUBJECT_MASK_STAND_IN } from '../core/subjectStandIn';
import { subjectStep } from './subjectSteps';
import { placeInRegion, sampledRegion } from '../core/subjectRegion';

let loading: Promise<OffThreadSession> | null = null;


/**
 * Loads the bundled model once, checked against its recorded checksum first, and runs it in a worker so the interface
 * never waits for it (it took 1-4 s per photo on the page's own thread on a phone).
 */
function load(): Promise<OffThreadSession> {
  loading ??= (async () => {
    assertModelAllowed('u2netp'); // switched off by the owner: no bytes are read, and callers fall back as for any unavailable model
    const updated = await installedModel('u2netp');
    let bytes: ArrayBuffer;
    if (updated) {
      bytes = updated.bytes; // a same-contract update, already checked against its signed checksum
    } else {
      const modelUrl = bundledModelUrl('u2netp.onnx');
      if (!modelUrl) throw new Error('The optional subject mask model is not installed in this preview. Manual masks and editing remain available.');
      const response = await fetch(modelUrl);
      if (!response.ok) throw new Error('The subject model could not be loaded.');
      bytes = await response.arrayBuffer();
      if (bytes.byteLength !== SUBJECT_MODEL.bytes || (await sha256Hex(bytes)) !== SUBJECT_MODEL.sha256) {
        throw new Error('The subject model file does not match its checksum, so it was not used.');
      }
    }
    return createOffThreadSession('u2netp', new Uint8Array(bytes), { onLost: () => { loading = null; } });
  })().catch((error) => {
    loading = null; // Allow a retry after a failure.
    console.warn('Subject tools failed to load', error);
    throw new Error(friendlyToolError(error));
  });
  return loading;
}

export interface DetectedSubject { grid: SubjectGrid; assessment: SubjectAssessment }

/** Find the most prominent subject in an unedited preview. Runs entirely on this device. */
export async function detectSubject(preview: HTMLCanvasElement, options: { maxCoverage?: number } = {}): Promise<DetectedSubject> {
  const map = await subjectMap(preview);
  const { w, h } = gridSizeFor(preview.height / preview.width);
  return outline(map, w, h, options.maxCoverage);
}

/**
 * The outline as a w × h grid and how clear the subject is (toGrid and assessSubject), worked out in the subject steps
 * worker. The map is copied for it, as the callers read it again.
 */
function outline(map: Float32Array, w: number, h: number, maxCoverage?: number, signal?: AbortSignal): Promise<DetectedSubject> {
  return subjectStep({ type: 'outline', map: map.slice(), size: SUBJECT_MODEL.inputSize, w, h, maxCoverage }, signal);
}

/** The model's subject map (inputSize × inputSize, 0 to 1) for a picture. */
async function subjectMap(preview: HTMLCanvasElement, signal?: AbortSignal): Promise<Float32Array> {
  const size = SUBJECT_MODEL.inputSize;
  const small = document.createElement('canvas');
  small.width = size;
  small.height = size;
  const context = small.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(preview, 0, 0, size, size);
  // TEST DOUBLE: browser tests only (VITE_SUBJECT_MASK_STAND_IN, set by playwright.config.ts, refused by release builds).
  // Its arithmetic runs in the subject steps worker (subjectSteps.ts), as the real model runs in its own.
  if (SUBJECT_MASK_STAND_IN) return subjectStep({ type: 'standInMap', rgba: context.getImageData(0, 0, size, size).data, size }, signal);
  const session = await load();
  const input = preprocess(context.getImageData(0, 0, size, size).data, size);
  const results = await session.run({ [session.inputNames[0]]: { data: input, dims: [1, 3, size, size] } });
  return readSubjectMap(results[session.outputNames[0]]?.data, size);
}

/**
 * The subject's outline in a cut-out at up to DETAIL_EDGE cells, refined against the cut-out's own pixels so the edge
 * follows feathers and fur rather than the model's 320-pixel view. Null if the cut-out can't be read.
 */
async function refinedDetail(map: Float32Array, piece: HTMLCanvasElement, region: SubjectDetail['region'], signal?: AbortSignal): Promise<SubjectDetail | null> {
  const { w, h } = detailSizeFor(piece.width, piece.height);
  const sample = document.createElement('canvas');
  sample.width = w;
  sample.height = h;
  const context = sample.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  context.drawImage(piece, 0, 0, w, h);
  // Brightness, the coarse map at this size and the guided filter (detailStep) run in the subject steps worker.
  const rgba = context.getImageData(0, 0, w, h).data;
  return { region, grid: await subjectStep({ type: 'detail', map: map.slice(), size: SUBJECT_MODEL.inputSize, rgba, w, h }, signal) };
}

/** How long the subject detector may take to steer a mask before the whole-photo search is used instead. */
const GUIDE_BUDGET_MS = 4000;

export interface GuidedSubject extends DetectedSubject {
  /** What the detector found and steered the mask by, or null when the whole photo was searched instead. */
  guide: { label: string; score: number } | null;
  /** The fine, edge-refined outline around the subject, when a cut-out was used. */
  detail: SubjectDetail | null;
  /** The box detector's own finding (detection, sharpness, coverage), exactly as `objectDetector.ts`'s
   * `findSubject` returns it - set only when the guided path actually steered the mask (mirrors `guide`'s
   * own null-on-fallback rule). This is NOT a second detection: it is the same box `guide` summarises, kept
   * here so a caller can run it through `autoCull.ts`'s real score/size/sharpness trust gate
   * (`judgeSubject`, the same logic `engine/subjectDetectAction.ts` uses for exactly this question) without
   * re-detecting anything. Advisory only - this module does not gate mask creation on it;
   * `assessment.usable` already decides that. */
  boxFinding: import('./objectDetector').FoundSubject | null;
}

/**
 * Find the subject's outline with the subject detector's help. `framed` is the unedited, framed photo drawn at up to
 * GUIDED_RENDER_EDGE pixels on its long side. The detector (searched in tiles, so small subjects are found) gives a box;
 * the outline is then found in a cut-out around it at the photo's own detail and laid on a finer grid. Without a
 * trustworthy box, or when the cut-out gives no clear subject, this is exactly the whole-photo search.
 */
export async function detectSubjectGuided(framed: HTMLCanvasElement, options: { maxCoverage?: number; signal?: AbortSignal } = {}): Promise<GuidedSubject> {
  assertSubjectActive(options.signal);
  const whole = async (): Promise<GuidedSubject> => {
    assertSubjectActive(options.signal);
    const scale = Math.min(1, 640 / Math.max(framed.width, framed.height));
    const preview = document.createElement('canvas');
    preview.width = Math.max(1, Math.round(framed.width * scale));
    preview.height = Math.max(1, Math.round(framed.height * scale));
    const context = preview.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(framed, 0, 0, preview.width, preview.height);
    const map = await subjectMap(preview, options.signal);
    assertSubjectActive(options.signal);
    const full = gridSizeFor(framed.height / framed.width);
    // The steps run in their worker now, so the photo is checked again after each: an aborted photo never gets a mask.
    const { grid, assessment } = await outline(map, full.w, full.h, options.maxCoverage, options.signal);
    assertSubjectActive(options.signal);
    const detail = assessment.usable ? await refinedDetail(map, framed, { x: 0, y: 0, w: 1, h: 1 }, options.signal) : null;
    assertSubjectActive(options.signal);
    return { grid, assessment, detail, guide: null, boxFinding: null };
  };

  // The outline model is the one that must work; if it can't load, say so now rather than after the detector runs.
  if (!SUBJECT_MASK_STAND_IN) await load(); // the test double needs no network
  assertSubjectActive(options.signal);
  let found: Awaited<ReturnType<typeof import('./objectDetector').findSubject>> = null;
  try {
    const { findSubject } = await import('./objectDetector');
    // The detector only steers; it never holds the mask up. Past its budget the whole-photo search is used.
    found = await boundedSubjectGuide(findSubject(framed, options.signal), GUIDE_BUDGET_MS, options.signal);
    assertSubjectActive(options.signal);
  } catch (error) {
    // A cancellation is never a licence to run another model on a stale photo.
    assertSubjectActive(options.signal);
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    // A missing or broken detector must not take subject masks away.
    return whole();
  }
  const region = guideRegion(found?.detection.box, found?.detection.score ?? 0, framed.width, framed.height);
  if (!found || !region) return whole();

  const { box, bounds } = sampledRegion(region, framed.width, framed.height);
  const piece = document.createElement('canvas');
  piece.width = box.w;
  piece.height = box.h;
  const context = piece.getContext('2d');
  if (!context) return whole();
  context.drawImage(framed, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  const map = await subjectMap(piece, options.signal);
  assertSubjectActive(options.signal);
  const localSize = gridSizeFor(piece.height / piece.width);
  const { grid: local, assessment } = await outline(map, localSize.w, localSize.h, 0.98, options.signal);
  assertSubjectActive(options.signal);
  if (!assessment.usable || !maskAgreesWithDetection(map, SUBJECT_MODEL.inputSize, box, found.detection.box)) return whole();
  const detail = await refinedDetail(map, piece, bounds, options.signal);
  assertSubjectActive(options.signal);
  // With a fine outline the whole-photo grid is only the fallback, so it stays at the ordinary size; without one it
  // carries the detail itself.
  const full = detail ? gridSizeFor(framed.height / framed.width) : guidedGridSize(framed.height / framed.width, bounds);
  return {
    grid: placeInRegion(local, bounds, full.w, full.h),
    assessment,
    guide: { label: found.detection.label, score: found.detection.score },
    detail,
    boxFinding: found,
  };
}

/**
 * Find the subject inside a cut-out the person chose (Select an area). The same as the guided search after its
 * detector step: the outline is traced in the cut-out and refined against its pixels.
 */
export async function detectSubjectInArea(piece: HTMLCanvasElement, bounds: SubjectDetail['region'], framedAspect: number): Promise<{ grid: SubjectGrid; assessment: SubjectAssessment; detail: SubjectDetail | null }> {
  const map = await subjectMap(piece);
  const localSize = gridSizeFor(piece.height / piece.width);
  const { grid: local, assessment } = await outline(map, localSize.w, localSize.h, 0.98);
  const detail = assessment.usable ? await refinedDetail(map, piece, bounds) : null;
  const full = gridSizeFor(framedAspect);
  return { grid: placeInRegion(local, bounds, full.w, full.h), assessment, detail };
}
