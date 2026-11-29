/// <reference lib="webworker" />
/**
 * The V3 edit worker. One job at a time, in the order sent.
 *
 * - analyse: takes the full-size 16-bit picture (handed over, or a picture file it decodes itself), keeps a 2560 px
 *   working copy, lets the full-size picture go, finds the subject on a 1024 px 8-bit copy (classical, no model), runs the
 *   automatic edit on the same copy, and renders before / after (same 16-bit maths as the export) and the mask overlay.
 * - render: renders "after" again from the kept working copy with a new recipe.
 * - export: frames and edits a full-size picture with the recipe and encodes a JPEG or a 16-bit TIFF.
 *
 * At most one full-size picture is alive here at a time; working copies are kept for the last few photos only.
 */
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { encodeTiff16, frameAndEditRgb16, master16Blocker, parseRgb16, rgb16ToRgba, shrinkRgb16, type Rgb16Image } from '../../core/master16';
import { downscaleRgb16 } from '../../core/rgb16Output';
import { findSubjectClassical, type SubjectFound } from '../../core/classicalSubject';
import { autoDevelop, recipeAtStrength } from '../../core/autoDevelop';
import type { V3AutoResult, V3SubjectResult } from '../contract';
import { decodeFullToRgb16, encodeRgba } from './decode';
import { fitLongEdge } from './helpers';
import type { AnalyseJob, EditJob, EditReply, EditSource, ExportJob, RenderJob } from './protocol';

const WORKING_EDGE = 2560;
const ANALYSIS_EDGE = 1024;
/** Working copies kept (each about 26 MB at 2560 x 1707): the photos the person is most likely reviewing. */
const KEEP_WORKING = 6;
const PREVIEW_QUALITY = 0.9;

const working = new Map<string, Rgb16Image>();

function post(reply: EditReply, transfer: Transferable[] = []) {
  self.postMessage(reply, transfer);
}

function keep(id: string, picture: Rgb16Image) {
  working.delete(id);
  working.set(id, picture);
  while (working.size > KEEP_WORKING) {
    const oldest = working.keys().next().value as string;
    working.delete(oldest);
  }
}

async function openFull(source: EditSource): Promise<Rgb16Image> {
  if ('buffer' in source) return parseRgb16(source.buffer, true);
  try {
    return await decodeFullToRgb16(source.picture);
  } catch {
    throw new Error('msgCouldNotDecode');
  }
}

function copyOf(picture: Rgb16Image): Rgb16Image {
  return { width: picture.width, height: picture.height, data: picture.data.slice() };
}

async function renderJpeg(picture: Rgb16Image, recipe: PhotoEdit): Promise<Blob> {
  if (master16Blocker(recipe, undefined)) throw new Error('msgEditNotSupported');
  const result = frameAndEditRgb16(copyOf(picture), 0, recipe, undefined);
  return encodeRgba(rgb16ToRgba(result), result.width, result.height, 'image/jpeg', PREVIEW_QUALITY);
}

/** The subject at full strength, the background dimmed: what the mask covers, shown without colour alone. */
async function maskOverlay(rgba: Uint8ClampedArray, width: number, height: number, weights: Float32Array): Promise<Blob> {
  const out = new Uint8ClampedArray(rgba.length);
  for (let p = 0, i = 0; p < width * height; p += 1, i += 4) {
    const keepShare = 0.22 + 0.78 * Math.min(1, Math.max(0, weights[p] ?? 0));
    out[i] = rgba[i] * keepShare; out[i + 1] = rgba[i + 1] * keepShare; out[i + 2] = rgba[i + 2] * keepShare; out[i + 3] = 255;
  }
  return encodeRgba(out, width, height, 'image/jpeg', 0.85);
}

function subjectSummary(found: SubjectFound | null): V3SubjectResult | null {
  if (!found) return null;
  return { grid: found.grid, box: found.box, confidence: found.confidence, method: found.method, coverage: found.coverage };
}

async function analyse(job: AnalyseJob) {
  post({ type: 'progress', job: job.job, step: 'decoding', progress: 0.1 });
  let full: Rgb16Image | null = await openFull(job.source);
  const pixels = { width: full.width, height: full.height };
  const work = shrinkRgb16(full, WORKING_EDGE);
  full = null; // the full-size picture goes now; only the working copy is kept
  keep(job.id, work);

  post({ type: 'progress', job: job.job, step: 'subject', progress: 0.3 });
  const small = shrinkRgb16(work, ANALYSIS_EDGE);
  const rgba = rgb16ToRgba(small);
  let found: SubjectFound | null = null;
  try {
    found = findSubjectClassical({ rgba, width: small.width, height: small.height, focusBox: job.focusBox });
  } catch {
    found = null;
  }

  post({ type: 'progress', job: job.job, step: 'auto', progress: 0.5 });
  const result = autoDevelop({ rgba, width: small.width, height: small.height, iso: job.iso, subject: found });
  const auto: V3AutoResult = {
    recipe: result.recipe, steps: result.steps, verdict: result.verdict, reason: result.reason,
    subject: subjectSummary(found), denoise: result.denoise,
  };
  const recipe = job.recipe ?? recipeAtStrength(result.recipe, job.strength);

  post({ type: 'progress', job: job.job, step: 'rendering', progress: 0.7 });
  const before = await renderJpeg(work, DEFAULT_EDIT);
  const after = await renderJpeg(work, recipe);
  const mask = found && found.confidence !== 'low' && found.weights.length === small.width * small.height
    ? await maskOverlay(rgba, small.width, small.height, found.weights) : null;
  post({ type: 'analysed', job: job.job, id: job.id, auto, recipe, before, after, mask, pixels });
}

async function render(job: RenderJob) {
  const work = working.get(job.id);
  if (!work) { post({ type: 'missing', job: job.job, id: job.id }); return; }
  keep(job.id, work);
  const after = await renderJpeg(work, job.recipe);
  post({ type: 'rendered', job: job.job, id: job.id, after });
}

async function exportOne(job: ExportJob) {
  if (master16Blocker(job.recipe, undefined)) throw new Error('msgExportEditNotSupported');
  post({ type: 'progress', job: job.job, step: 'decoding', progress: 0.1 });
  let picture: Rgb16Image | null = await openFull(job.source);
  post({ type: 'progress', job: job.job, step: 'rendering', progress: 0.3 });
  picture = frameAndEditRgb16(picture, 0, job.recipe, undefined);
  const size = fitLongEdge(picture.width, picture.height, job.longEdge);
  if (size.width !== picture.width || size.height !== picture.height) picture = downscaleRgb16(picture, size.width, size.height);
  post({ type: 'progress', job: job.job, step: 'encoding', progress: 0.8 });
  const { width, height } = picture;
  let file: Blob;
  if (job.format === 'tiff16') file = encodeTiff16(picture);
  else {
    const rgba = rgb16ToRgba(picture);
    picture = null;
    file = await encodeRgba(rgba, width, height, 'image/jpeg', Math.min(1, Math.max(0.5, job.quality)));
  }
  post({ type: 'exported', job: job.job, file, width, height });
}

async function run(job: EditJob) {
  if (job.type === 'forget') {
    if (job.id) working.delete(job.id); else working.clear();
    return;
  }
  try {
    post({ type: 'started', job: job.job });
    if (job.type === 'analyse') await analyse(job);
    else if (job.type === 'render') await render(job);
    else await exportOne(job);
  } catch (error) {
    const message = error instanceof Error && /^(msg|problem)[A-Z]/.test(error.message) ? error.message : 'msgEditFailed';
    post({ type: 'error', job: job.job, message });
  }
}

let chain: Promise<void> = Promise.resolve();
self.onmessage = (event: MessageEvent<EditJob>) => {
  const job = event.data;
  chain = chain.then(() => run(job));
};
