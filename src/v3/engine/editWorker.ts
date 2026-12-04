/// <reference lib="webworker" />
/**
 * A V3 edit worker. The engine runs two of them, one per lane (scheduler.ts):
 *
 * - foreground: the photo on screen. Renders (an exact ImageBitmap, no JPEG round trip), proxies for the GPU draft,
 *   100% detail tiles and `editNow` analyses. Working copies handed over by the background lane are adopted, so nothing
 *   is developed twice.
 * - background: analyses for the pick queue (handing each working copy and its denoised stage over) and exports.
 *
 * Jobs wait in a priority queue: a render is never served behind an analyse or an export, and the newest render for a
 * photo replaces an older one still waiting (that one is answered 'superseded', so nobody waits for ever).
 *
 * - analyse: takes the 16-bit picture (handed over: a RAW's half-size develop, or its full develop where the half one
 *   would be shorter than the working copy; or a picture file it decodes itself), keeps a 2560 px
 *   working copy, lets the full-size picture go, finds the subject on a 1024 px 8-bit copy (classical, no model; or the
 *   outline the background pipeline drew with the optional SAM 2.1 pack, its edge tied to this copy again), runs the
 *   automatic edit on the same copy, and renders before / after (same 16-bit maths as the export) and the mask overlay.
 * - render: renders "after" again from the kept working copy with a new recipe, reusing the denoised stage
 *   (stagedRender.ts) when the stage settings did not change.
 * - export: frames (the base frame) and edits a full-size picture once, then cuts, sizes and encodes every chosen
 *   format from it (formatsRender.ts) as JPEG or 16-bit TIFF.
 *
 * At most one full-size picture is alive here at a time (an export, or the 100% detail stage); working copies are kept
 * for the last few photos only.
 */
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { registerLut } from '../../core/cubeLut';
import { ditherRgb16ToRgba8 } from '../../core/rgb16Output';
import {
  editStageKey, editStageRgb16Area, encodeTiff16, finishStageRgb16, frameAndEditRgb16Threaded, master16Blocker, parseRgb16, rgb16ToRgba, shrinkRgb16, type DenoiseThreads, type Rgb16Image,
} from '../../core/master16';
import { finishOnStage, keepStage, renderWorking, renderWorkingSplit, staleStage, stageOfThreaded, type OtherStage, type StageCache } from './stagedRender';
import { portHelper, TonePool, tonePoolSize } from './tonePool';
import { findSubjectClassical, type SubjectFound } from '../../core/classicalSubject';
import { autoDevelop, recipeAtStrength, type AutoSubject } from '../../core/autoDevelop';
import { subjectFromOutline } from '../../core/subjectMaskFusion';
import { eyeInSubject, type EyeSearchHints } from './eyePoint';
import type { V3AutoResult, V3SubjectResult } from '../contract';
import { encodeSavedJpeg } from './jpegSave';
import { decodeFullToRgb16, encodeRgba } from './decode';
import { isPng16RgbHead, PNG_HEAD_BYTES, readPng16 } from '../../core/png16';
import { renderFormats } from './formatsRender';
import { LaneQueue, type JobClass } from './scheduler';
import { makeProxy } from './proxy';
import { DetailSession, stageFull, stepTileBox } from './detailTile';
import { regionCovers, regionFor } from './regionDetail';
import { DEFAULT_FRAMING, lensCentre } from '../../core/photoFraming';
import type {
  AdoptJob, AnalyseJob, DetailOpenJob, DetailTilesJob, EditHelperPorts, EditHostMessage, EditJob, EditReply, EditSource, EncodeJob, ExportJob, LutMessage, NativeStageAnswer,
  NativeStageAsk, ProxyJob, RenderJob, ThreadsJob,
} from './protocol';
import { workingPreview } from './workingPreview';
import { keepWorkingCopy } from './workingCopyCache';
import { WORKING_COPY_MADE } from './protocol';
import { pureWhiteShare } from '../../core/highlightRecovery';

const ANALYSIS_EDGE = 1024;
/** Last rendered pictures kept for a later JPEG encode. */
const KEEP_RENDERED = 2;
/** Proxies' mask alphas kept for reuse. */
const KEEP_PROXY_ALPHAS = 3;
const PREVIEW_QUALITY = 0.9;

const working = new Map<string, Rgb16Image>();
/** Denoised working copies, for the photos most recently rendered (stagedRender.ts). */
const staged: StageCache = new Map();
const rendered = new Map<string, { rgba: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }>();
const proxyAlphas = new Map<string, { id: string; alpha: Uint8Array; key: string }[]>();
let detail: DetailSession | null = null;
/** The unstaged full-size develop behind `detail`, when there is room for it: a stage change needs no new develop. */
let detailSource: { id: string; picture: Rgb16Image } | null = null;
/**
 * The photo whose 100% develop is decoding or staging, and whether a forget has let it go meanwhile. The threaded stage
 * waits on its helpers, so forgets are taken in while it runs: a cancelled develop then keeps nothing, because the page
 * has already let the full-size lock go and another full-size picture may be on its way.
 */
let opening: { id: string; dropped: boolean } | null = null;
/**
 * Helper threads for the release-to-exact render's whole-photo tone pass (about 1 s of one core on a 2560 px working
 * copy): each pixel is toned on its own, so it is split into bands and toned at once on the lane's share of the
 * foreground cores, with the same code, so the pixels are the same. Made on the first render; any helper that fails is
 * done here instead. The engine sends the share from the core budget ('threads'); until then, editing alone.
 */
/**
 * Where this worker cannot start workers (the app shells), the page starts the helpers and hands over a port to each
 * (EditHelperPorts): the pool's helpers are then those ports, each handed back here when the pool lets it go.
 */
const helperPorts: MessagePort[] = [];
let pageHelpers = 0;
const tonePool = new TonePool(tonePoolSize(typeof navigator === 'undefined' ? 1 : navigator.hardwareConcurrency), () => {
  if (nestedWorkers) return new Worker(new URL('./toneWorker.ts', import.meta.url), { type: 'module', name: 'inflight-v3-tone' });
  const port = helperPorts.pop();
  if (!port) throw new Error('No tone helper is free.');
  return portHelper(port, (back) => helperPorts.push(back));
});
/** False where a worker started from here cannot load (the page says so first, EditHostMessage); helpers then come from the page. */
let nestedWorkers = true;
/** The own denoise's tiles for analyses, renders, the export and the 100% develop go to the tone helpers (tonePool.ts `denoiseTiles`). */
const denoiseThreads: DenoiseThreads = () => (nestedWorkers || pageHelpers > 0 ? tonePool.denoiseTiles() : Promise.resolve(null));

/**
 * The Rust edit stage for working copies, through the page (only the page reaches the desktop app's command): on when
 * the page says it can (EditHostMessage `nativeStage`: desktop, flag 'rust-stage'). Analyses, renders and proxies ask
 * it first; the 100% view and exports keep the TypeScript stage. Any failure: the TypeScript stage, as before.
 */
let nativeStage = false;
let nextAsk = 0;
const asked = new Map<number, (answer: NativeStageAnswer) => void>();
const rustStage: OtherStage = (picture, recipe, lens) => {
  if (!nativeStage) return Promise.resolve(null);
  const ask = (nextAsk += 1);
  const buffer = picture.data.slice().buffer as ArrayBuffer;
  return new Promise((resolve) => {
    asked.set(ask, (answer) => resolve(answer.buffer && answer.width === picture.width && answer.height === picture.height
      ? { width: answer.width, height: answer.height, data: new Uint16Array(answer.buffer) } : null));
    self.postMessage({ type: 'native-stage', ask, width: picture.width, height: picture.height, buffer, recipe, lens } satisfies NativeStageAsk, [buffer]);
  });
};

function post(reply: EditReply, transfer: Transferable[] = []) {
  self.postMessage(reply, transfer);
}

function keepIn<T>(map: Map<string, T>, id: string, value: T, limit: number) {
  map.delete(id);
  map.set(id, value);
  while (map.size > limit) map.delete(map.keys().next().value as string);
}

const keep = (id: string, picture: Rgb16Image) => keepWorkingCopy(working, id, picture);

async function openFull(source: EditSource): Promise<Rgb16Image> {
  if ('buffer' in source) return parseRgb16(source.buffer, true);
  // A 16-bit RGB PNG (a panorama or focus stack made here) is read value by value, so its precision is kept for edits
  // and exports; any other picture, or one that does not read, is decoded as before.
  if (isPng16RgbHead(new Uint8Array(await source.picture.slice(0, PNG_HEAD_BYTES).arrayBuffer()))) {
    try { return await readPng16(new Uint8Array(await source.picture.arrayBuffer())); } catch { /* decoded below */ }
  }
  try {
    return await decodeFullToRgb16(source.picture);
  } catch {
    throw new Error('msgCouldNotDecode');
  }
}

async function toBitmap(rgba: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): Promise<ImageBitmap> {
  return createImageBitmap(new ImageData(rgba, width, height));
}

async function renderJpeg(id: string | null, picture: Rgb16Image, recipe: PhotoEdit): Promise<{ blob: Blob; rgba: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }> {
  if (master16Blocker(recipe, undefined)) throw new Error('msgEditNotSupported');
  const result = renderWorking(staged, id, picture, recipe);
  const rgba = ditherRgb16ToRgba8(result);
  return { blob: await encodeRgba(rgba, result.width, result.height, 'image/jpeg', PREVIEW_QUALITY), rgba, width: result.width, height: result.height };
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

/**
 * The subject for the review screen, with the likely eye inside it (model-free, for Zoom to eye), looked for only in a
 * region known to be the animal: the outline, the detector's box, round the AF point, or a compact classical subject.
 */
function subjectSummary(found: AutoSubject | null, rgba: Uint8ClampedArray, width: number, height: number, hints: EyeSearchHints): V3SubjectResult | null {
  if (!found) return null;
  const eye = eyeInSubject(rgba, width, height, found, hints);
  return { grid: found.grid, box: found.box, confidence: found.confidence, method: found.method, coverage: found.coverage, eye };
}

async function analyse(job: AnalyseJob) {
  post({ type: 'progress', job: job.job, step: 'decoding', progress: 0.1 });
  let full: Rgb16Image | null = await openFull(job.source);
  // The original's size: a RAW's half-size develop is not it (the engine sends the full develop's size with it).
  const pixels = job.pixels ?? { width: full.width, height: full.height };
  // Long enough that the photo at Fit on this screen, even full screen, is never enlarged (2560 px or more).
  const work = workingPreview(full, pixels, job.screen);
  full = null; // the full-size picture goes now; only the working copy is kept
  staged.delete(job.id);
  rendered.delete(job.id);

  // The full-size picture is gone (only the working copy is kept): the engine lets this photo's full-size slot go.
  post({ type: 'progress', job: job.job, step: 'subject', progress: WORKING_COPY_MADE });
  const small = shrinkRgb16(work, ANALYSIS_EDGE);
  const rgba = rgb16ToRgba(small);
  let classical: SubjectFound | null = null;
  try {
    classical = findSubjectClassical({ rgba, width: small.width, height: small.height, focusBox: job.focusBox });
  } catch {
    classical = null;
  }
  let found: AutoSubject | null = classical;
  if (job.outline) {
    // The pipeline's SAM 2.1 outline (made on the small preview): its edge tied to this copy, checked against the
    // classical subject. Unusable, or strongly contradicted by a sure classical subject: the classical one stands.
    try {
      const outlined = subjectFromOutline(job.outline, rgba, small.width, small.height, classical);
      if (outlined && outlined.method === 'sam2.1' && outlined.confidence !== 'low') {
        found = { grid: outlined.grid, weights: outlined.weights, box: outlined.box, confidence: outlined.confidence, coverage: outlined.coverage, method: 'subject-outline' };
      }
    } catch {
      found = classical;
    }
  }

  post({ type: 'progress', job: job.job, step: 'auto', progress: 0.5 });
  const result = autoDevelop({ rgba, width: small.width, height: small.height, iso: job.iso, subject: found });
  const auto: V3AutoResult = {
    recipe: result.recipe, steps: result.steps, verdict: result.verdict, reason: result.reason,
    subject: subjectSummary(found, rgba, small.width, small.height, { detectorBox: job.detectorBox ?? null, focusBox: job.focusBox }), denoise: result.denoise,
    // What the develop rounded to pure white: the engine's cue to offer the highlights back (highlightRecovery.ts).
    whiteShare: pureWhiteShare(work),
  };
  const recipe = job.recipe ?? recipeAtStrength(result.recipe, job.strength);

  post({ type: 'progress', job: job.job, step: 'rendering', progress: 0.7 });
  const before = (await renderJpeg(null, work, DEFAULT_EDIT)).blob;
  const mask = found && found.confidence !== 'low' && found.weights.length === small.width * small.height
    ? await maskOverlay(rgba, small.width, small.height, found.weights) : null;
  if (job.handOver) {
    // Background lane: render "after" with a stage of its own, then hand the working copy and that stage over. The own
    // denoise (about 17 s of one core on a 45 MP photo's 2560 px copy at ISO 3200) runs its tiles on the lane's helpers.
    const stage = await stageOfThreaded(new Map(), null, work, recipe, denoiseThreads, rustStage);
    if (master16Blocker(recipe, undefined)) throw new Error('msgEditNotSupported');
    const out: Rgb16Image = { width: stage.picture.width, height: stage.picture.height, data: stage.picture.data.slice() };
    finishStageRgb16(out, recipe);
    const afterRgba = ditherRgb16ToRgba8(out);
    const after = await encodeRgba(afterRgba, out.width, out.height, 'image/jpeg', PREVIEW_QUALITY);
    const workBuffer = work.data.buffer as ArrayBuffer;
    const stageBuffer = stage.picture.data.buffer as ArrayBuffer;
    post({
      type: 'analysed', job: job.job, id: job.id, auto, recipe, before, after, mask, pixels,
      working: { buffer: workBuffer, width: work.width, height: work.height, stage: { buffer: stageBuffer, key: stage.key } },
    }, [workBuffer, stageBuffer]);
    return;
  }
  keep(job.id, work);
  // The stage first, its own denoise on the lane's helpers; the render below finds it kept and only finishes it.
  await stageOfThreaded(staged, job.id, work, recipe, denoiseThreads, rustStage);
  const after = await renderJpeg(job.id, work, recipe);
  keepIn(rendered, job.id, { rgba: after.rgba, width: after.width, height: after.height }, KEEP_RENDERED);
  const bitmap = await toBitmap(after.rgba, after.width, after.height);
  post({ type: 'analysed', job: job.job, id: job.id, auto, recipe, before, after: after.blob, mask, pixels, bitmap }, [bitmap]);
}

function adopt(job: AdoptJob) {
  const picture: Rgb16Image = { width: job.width, height: job.height, data: new Uint16Array(job.buffer) };
  keep(job.id, picture);
  rendered.delete(job.id);
  if (job.stage) keepStage(staged, job.id, { key: job.stage.key, picture: { width: job.width, height: job.height, data: new Uint16Array(job.stage.buffer) } });
  else staged.delete(job.id);
  post({ type: 'adopted', job: job.job, id: job.id });
}

async function render(job: RenderJob) {
  const work = working.get(job.id);
  if (!work) { post({ type: 'missing', job: job.job, id: job.id }); return; }
  if (master16Blocker(job.recipe, undefined)) throw new Error('msgEditNotSupported');
  keep(job.id, work);
  const started = performance.now();
  const tone = (data: Uint16Array, recipe: PhotoEdit) => tonePool.tone(data, recipe);
  const stale = job.quick ? staleStage(staged, job.id, job.recipe) : null;
  if (stale) {
    // The stage settings changed: this recipe on the kept stage now (under a second), the exact one follows.
    const quick = await finishOnStage(stale, job.recipe, tone);
    const bitmap = await toBitmap(ditherRgb16ToRgba8(quick), quick.width, quick.height);
    post({ type: 'rendered', job: job.job, id: job.id, bitmap, width: quick.width, height: quick.height, ms: performance.now() - started, stale: true }, [bitmap]);
    return;
  }
  const result = await renderWorkingSplit(staged, job.id, work, job.recipe, (data, recipe) => tonePool.tone(data, recipe), denoiseThreads, rustStage);
  const rgba = ditherRgb16ToRgba8(result);
  keepIn(rendered, job.id, { rgba, width: result.width, height: result.height }, KEEP_RENDERED);
  const bitmap = await toBitmap(rgba, result.width, result.height);
  post({ type: 'rendered', job: job.job, id: job.id, bitmap, width: result.width, height: result.height, ms: performance.now() - started }, [bitmap]);
}

async function encode(job: EncodeJob) {
  const last = rendered.get(job.id);
  if (!last) { post({ type: 'superseded', job: job.job }); return; }
  const after = await encodeRgba(last.rgba, last.width, last.height, 'image/jpeg', PREVIEW_QUALITY);
  post({ type: 'encoded', job: job.job, id: job.id, after });
}

async function proxy(job: ProxyJob) {
  const work = working.get(job.id);
  if (!work) { post({ type: 'missing', job: job.job, id: job.id }); return; }
  const stage = await stageOfThreaded(staged, job.id, work, job.recipe, denoiseThreads, rustStage);
  const made = makeProxy(stage.picture, job.recipe, job.edge, proxyAlphas.get(job.id));
  keepIn(proxyAlphas, job.id, made.maskAlphas, KEEP_PROXY_ALPHAS);
  const bitmap = await toBitmap(made.rgba, made.width, made.height);
  // Alphas are copied out (the kept ones are reused for the next proxy), so they can be transferred.
  const maskAlphas = made.maskAlphas.map((m) => ({ id: m.id, alpha: m.alpha.slice() }));
  post({
    type: 'proxied', job: job.job, id: job.id, bitmap, width: made.width, height: made.height, edge: job.edge, stageKey: stage.key, maskAlphas,
  }, [bitmap, ...maskAlphas.map((m) => m.alpha.buffer as ArrayBuffer)]);
}

/**
 * Whether the unstaged full-size picture can be kept beside the stage (about 270 MB more for a 45 MP frame), so a
 * Noise or Heal change stages again without a second develop: only when the engine says the device has room (it
 * reported 8 GB or more; unknown is not room) and the frame is at most about 70 MP.
 */
function roomForUnstaged(picture: Rgb16Image, asked: boolean | undefined): boolean {
  return asked === true && picture.width * picture.height * 6 <= 420 * 1024 * 1024;
}

/**
 * The desktop app's 100% view (DetailOpenJob `area`): the whole develop is kept, unchanged, and only the region around
 * the tiles on screen is staged from it (master16.ts editStageRgb16Area); a pan past it stages the next region from the
 * kept develop. Value for value that region of the whole picture's stage.
 */
async function detailOpenArea(job: DetailOpenJob & { area: NonNullable<DetailOpenJob['area']> }) {
  const mine = (opening = { id: job.id, dropped: false });
  const started = performance.now();
  let full: Rgb16Image;
  if (job.source) {
    detail = null; // one full-size picture at a time
    detailSource = null;
    post({ type: 'progress', job: job.job, step: 'decoding', progress: 0.1 });
    full = await openFull(job.source);
    detailSource = { id: job.id, picture: full };
  } else {
    if (!detailSource || detailSource.id !== job.id) { opening = null; post({ type: 'missing', job: job.job, id: job.id }); return; }
    detail = null;
    full = detailSource.picture;
  }
  post({ type: 'progress', job: job.job, step: 'staging', progress: 0.4 });
  const size = { width: full.width, height: full.height };
  const rects = job.area.step > 1
    ? job.area.rects.flatMap((rect) => stepTileBox(size.width, size.height, job.recipe, rect, job.area.step) ?? [])
    : job.area.rects;
  const area = regionFor(rects, job.area.subject, size) ?? { x: 0, y: 0, ...size };
  const staged = await editStageRgb16Area(full, job.recipe, lensCentre(full.width, full.height, DEFAULT_FRAMING, 0), denoiseThreads, area);
  opening = null;
  if (mine.dropped) {
    if (detailSource?.id === job.id) detailSource = null;
    post({ type: 'superseded', job: job.job });
    return;
  }
  detail = new DetailSession(job.id, staged, editStageKey(job.recipe), { x: area.x, y: area.y, fullWidth: full.width, fullHeight: full.height }, true);
  post({ type: 'detail-ready', job: job.job, id: job.id, width: full.width, height: full.height, ms: performance.now() - started });
}

async function detailOpen(job: DetailOpenJob) {
  if (job.area) { await detailOpenArea({ ...job, area: job.area }); return; }
  const mine = (opening = { id: job.id, dropped: false });
  const started = performance.now();
  let full: Rgb16Image;
  if (job.source) {
    detail = null; // one full-size picture at a time
    detailSource = null;
    post({ type: 'progress', job: job.job, step: 'decoding', progress: 0.1 });
    full = await openFull(job.source);
    if (roomForUnstaged(full, job.keepSource)) detailSource = { id: job.id, picture: { width: full.width, height: full.height, data: full.data.slice() } };
  } else {
    // Stage again from the kept full-size picture: no develop.
    if (!detailSource || detailSource.id !== job.id) { opening = null; post({ type: 'missing', job: job.job, id: job.id }); return; }
    detail = null;
    const kept = detailSource.picture;
    full = { width: kept.width, height: kept.height, data: kept.data.slice() };
  }
  post({ type: 'progress', job: job.job, step: 'staging', progress: 0.4 });
  const region = job.region ? { x: job.region.x, y: job.region.y, fullWidth: job.region.fullWidth, fullHeight: job.region.fullHeight } : undefined;
  const key = await stageFull(full, job.recipe, denoiseThreads, region);
  opening = null;
  if (mine.dropped) {
    if (detailSource?.id === job.id) detailSource = null;
    post({ type: 'superseded', job: job.job });
    return;
  }
  detail = new DetailSession(job.id, full, key, region ?? null);
  post({ type: 'detail-ready', job: job.job, id: job.id, width: full.width, height: full.height, ms: performance.now() - started });
}

async function tiles(job: DetailTilesJob) {
  if (!detail || detail.id !== job.id) { post({ type: 'missing', job: job.job, id: job.id }); return; }
  if (master16Blocker(job.recipe, undefined)) throw new Error('msgEditNotSupported');
  const started = performance.now();
  const session = detail, held = session.holds, full = { width: session.width, height: session.height };
  const made = session.iterateTiles(job.recipe, job.rects, job.step ?? 1, (rects) => regionCovers(held, rects, full));
  if (made === 'outside') { post({ type: 'outside', job: job.job, id: job.id }); return; }
  if (!made) { detail = null; post({ type: 'missing', job: job.job, id: job.id }); return; }
  const out: { rect: DetailTilesJob['rects'][number]; bitmap: ImageBitmap }[] = [];
  let sent = false;
  try {
    for (const tile of made) {
      const bitmap = await toBitmap(ditherRgb16ToRgba8(tile.picture, Math.round(tile.rect.x / (job.step ?? 1)), Math.round(tile.rect.y / (job.step ?? 1))), tile.picture.width, tile.picture.height);
      if (detail !== session) {
        bitmap.close();
        post({ type: 'superseded', job: job.job });
        return;
      }
      if (job.stream) post({ type: 'tile-part', job: job.job, id: job.id, rect: tile.rect, bitmap }, [bitmap]);
      else out.push({ rect: tile.rect, bitmap });
    }
    post({ type: 'tiles', job: job.job, id: job.id, tiles: out, ms: performance.now() - started }, out.map((t) => t.bitmap));
    sent = true; // ownership moved to the page
  } finally {
    if (!sent) for (const tile of out) tile.bitmap.close();
  }
}

async function exportOne(job: ExportJob) {
  if (master16Blocker(job.recipe, job.framing)) throw new Error('msgExportEditNotSupported');
  post({ type: 'progress', job: job.job, step: 'decoding', progress: 0.1 });
  let picture: Rgb16Image | null = await openFull(job.source);
  post({ type: 'progress', job: job.job, step: 'rendering', progress: 0.3 });
  // One frame and edit of the whole picture; every format is cut from it (formatsRender.ts), so all match the review.
  // The own denoise's tiles go to the tone helpers too (tonePool.ts `denoiseTiles`): the same pixels, on every spare core.
  picture = await frameAndEditRgb16Threaded(picture, 0, job.recipe, job.framing, denoiseThreads);
  const quality = Math.min(1, Math.max(0.5, job.quality));
  // Saved JPEGs use InFlight's own encoder (jpegSave.ts), not the browser's: the same file from Chrome, Safari, the
  // desktop apps and the processing service. Previews on screen keep the browser's faster encoder.
  const encodeOut = async (out: Rgb16Image) => (job.format === 'tiff16' ? encodeTiff16(out) : encodeSavedJpeg(out, quality));
  const files = await renderFormats(picture, job.formats, job.hold, encodeOut, (done, total) => {
    post({ type: 'progress', job: job.job, step: 'encoding', progress: 0.4 + 0.6 * (done / total) });
  });
  picture = null;
  post({ type: 'exported', job: job.job, files });
}

type Queueable = Exclude<EditJob, { type: 'forget' }>;

const classOf = (job: Queueable): JobClass => job.type;
const photoOf = (job: Queueable): string | null => ('id' in job ? job.id : null);

async function run(job: Queueable, waitedMs: number) {
  try {
    post({ type: 'started', job: job.job, waitedMs });
    if (job.type === 'analyse') await analyse(job);
    else if (job.type === 'adopt') adopt(job);
    else if (job.type === 'outline') await outline(job);
    else if (job.type === 'render') await render(job);
    else if (job.type === 'encode') await encode(job);
    else if (job.type === 'proxy') await proxy(job);
    else if (job.type === 'detail-open') await detailOpen(job);
    else if (job.type === 'tile') await tiles(job);
    else await exportOne(job);
  } catch (error) {
    const message = error instanceof Error && /^(msg|problem)[A-Z]/.test(error.message) ? error.message : 'msgEditFailed';
    post({ type: 'error', job: job.job, message });
  }
}

/**
 * A late subject outline (protocol.ts OutlineJob): the subject found again on the kept working copy, exactly as
 * `analyse` finds it when the outline is in (classical first, then the outline checked against it). The automatic
 * recipe is not worked out again here; the engine decides whether and how the new subject is used.
 */
async function outline(job: Extract<EditJob, { type: 'outline' }>) {
  const work = working.get(job.id);
  if (!work) { post({ type: 'missing', job: job.job, id: job.id }); return; }
  const small = shrinkRgb16(work, ANALYSIS_EDGE);
  const rgba = rgb16ToRgba(small);
  let classical: SubjectFound | null = null;
  try { classical = findSubjectClassical({ rgba, width: small.width, height: small.height, focusBox: job.focusBox }); } catch { classical = null; }
  const outlined = subjectFromOutline(job.outline, rgba, small.width, small.height, classical);
  if (!outlined || outlined.method !== 'sam2.1' || outlined.confidence === 'low') {
    post({ type: 'outlined', job: job.job, id: job.id, subject: null, mask: null });
    return;
  }
  const found: AutoSubject = { grid: outlined.grid, weights: outlined.weights, box: outlined.box, confidence: outlined.confidence, coverage: outlined.coverage, method: 'subject-outline' };
  const mask = await maskOverlay(rgba, small.width, small.height, outlined.weights);
  post({ type: 'outlined', job: job.job, id: job.id, subject: subjectSummary(found, rgba, small.width, small.height, { detectorBox: job.detectorBox ?? null, focusBox: job.focusBox }), mask });
}

const queue = new LaneQueue<Queueable>();
let busy = false;

async function pump() {
  if (busy) return;
  busy = true;
  try {
    for (let next = queue.next(); next; next = queue.next()) await run(next.job, performance.now() - next.at);
  } finally {
    busy = false;
  }
}

function forget(job: Extract<EditJob, { type: 'forget' }>) {
  if (job.detailOnly && job.sourceOnly) { if (!job.id || detailSource?.id === job.id) detailSource = null; return; }
  if (opening && (!job.id || opening.id === job.id)) opening.dropped = true; // a 100% develop still running keeps nothing
  if (job.detailOnly) {
    if (!job.id || detail?.id === job.id) detail = null;
    if (!job.id || detailSource?.id === job.id) detailSource = null;
    return;
  }
  if (job.id) {
    working.delete(job.id); staged.delete(job.id); rendered.delete(job.id); proxyAlphas.delete(job.id);
    if (detail?.id === job.id) detail = null;
    if (detailSource?.id === job.id) detailSource = null;
    for (const dropped of queue.drop(job.id)) post({ type: 'superseded', job: dropped.job });
  } else {
    working.clear(); staged.clear(); rendered.clear(); proxyAlphas.clear(); detail = null; detailSource = null;
    for (const dropped of queue.drop()) post({ type: 'superseded', job: dropped.job });
  }
}

self.onmessage = (event: MessageEvent<EditJob | ThreadsJob | EditHostMessage | EditHelperPorts | NativeStageAnswer | LutMessage>) => {
  const job = event.data;
  if (job.type === 'lut') { registerLut(job.lut); return; }
  if (job.type === 'threads') { tonePool.resize(job.toneHelpers); return; }
  if (job.type === 'host') { nestedWorkers = job.nestedWorkers; nativeStage = job.nativeStage === true; return; }
  if (job.type === 'helper-ports') { helperPorts.push(...job.ports); pageHelpers += job.ports.length; return; }
  if (job.type === 'native-staged') { const answer = asked.get(job.ask); asked.delete(job.ask); answer?.(job); return; }
  if (job.type === 'forget') { forget(job); return; }
  for (const dropped of queue.push(job, classOf(job), photoOf(job), performance.now())) post({ type: 'superseded', job: dropped.job });
  void pump();
};
