import { createTimedSession } from './modelTiming';
import { recordModelLoad, recordModelRun } from '../core/modelStats';
import { sha256Hex } from '../core/sha256';
import { friendlyToolError } from '../core/toolErrors';
import { bundledModelUrl } from './bundledModelAssets';
import { installedModel } from './modelUpdater';
import type { DetectorAgreement } from '../core/rfDetr';
import { DETECTOR_MODEL, boxSharpness, detectorWorkerCount, decodeTile, mergeDetections, sharpnessCrop, tilePlan, tileScale, toInput, type Box, type Detection } from '../core/objectDetection';
import { loadOrt, ortOptions, ortPlanForWorkers } from './ortRuntime';

type Ort = typeof import('onnxruntime-web/wasm');
interface Loaded { ort: Ort; session: import('onnxruntime-web/wasm').InferenceSession }
let loading: Promise<Loaded> | null = null;

/** The checked model file, fetched once and shared with every worker. A failure is remembered for the rest of a scan. */
let model: Promise<{ bytes: ArrayBuffer; sha256: string }> | null = null;
function verifiedModel() {
  model ??= (async () => {
    // A same-contract update installed from the signed manifest (already checked against its signed checksum) comes first.
    const updated = await installedModel('yolox-tiny');
    if (updated) return updated;
    const modelUrl = bundledModelUrl(DETECTOR_MODEL.file);
    if (!modelUrl) throw new Error('The optional subject detector is not installed in this preview. Original photos and manual editing remain available.');
    const response = await fetch(modelUrl);
    if (!response.ok) throw new Error('The subject detector could not be loaded.');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== DETECTOR_MODEL.bytes || (await sha256Hex(bytes)) !== DETECTOR_MODEL.sha256) {
      throw new Error('The subject detector file does not match its checksum, so it was not used.');
    }
    return { bytes, sha256: DETECTOR_MODEL.sha256 };
  })();
  return model;
}

/** Call at the start of a scan: a model that failed earlier gets a fresh try, but never more than one per scan. */
export function resetDetectorFailure(): void {
  if (failed) { pool = null; model = null; loading = null; failed = false; }
}
let failed = false;

export async function detectorModelVersion(): Promise<string> {
  try { return (await verifiedModel()).sha256; } catch (error) { failed = true; throw error; }
}

function load(): Promise<Loaded> {
  loading ??= (async () => {
    const { bytes } = await verifiedModel();
    const ort = await loadOrt(undefined, true);
    const session = await createTimedSession(ort, 'yolox-tiny', new Uint8Array(bytes), ortOptions());
    return { ort, session };
  })().catch((error) => {
    failed = true;
    console.warn('Subject detector failed to load', error);
    throw new Error(friendlyToolError(error));
  });
  return loading;
}

/**
 * Background workers that each hold one copy of the model. Several photos can be looked at at once, and the interface
 * thread is never blocked by inference. If workers cannot be started the model runs here instead, as before.
 */
interface Slot {
  worker: Worker;
  busy: boolean;
  /** Jobs of the searches this worker holds the picture for, waiting for it (see Look). */
  queue: Array<(slot: Slot) => void>;
  /** How many searches this worker holds the picture for now. */
  looks: number;
}
let pool: Promise<Slot[] | null> | null = null;
const waiting: Array<(slot: Slot) => void> = [];
const pending = new Map<number, { resolve: (data: unknown) => void; reject: (error: Error) => void }>();
let nextId = 1;

function startPool(): Promise<Slot[] | null> {
  pool ??= (async () => {
    if (typeof Worker === 'undefined') return null;
    let bytes: ArrayBuffer;
    try {
      ({ bytes } = await verifiedModel()); // one request, one checksum, whatever the number of workers
    } catch (problem) {
      failed = true;
      throw new Error(friendlyToolError(problem));
    }
    try {
      const slots: Slot[] = [];
      const count = detectorWorkerCount(typeof navigator === 'undefined' ? 4 : navigator.hardwareConcurrency || 4);
      const plan = ortPlanForWorkers(count); // the workers share the cores, so several never oversubscribe the CPU
      const starting: Promise<void>[] = [];
      for (let k = 0; k < count; k += 1) {
        // Each worker's copy of the model (20 MB) is made in a task of its own, not with the checksum and the others in
        // one: together they held the page for 70-95 ms under load (tests/v2-responsive-under-load.spec.ts).
        await new Promise((resolve) => setTimeout(resolve, 0));
        starting.push(startWorker(bytes, plan, slots));
        starting[k].catch(() => {}); // awaited together below; this only keeps an early failure from counting as unhandled
      }
      await Promise.all(starting);
      return slots;
    } catch (problem) {
      console.warn('Detector workers could not start; running on the main thread', problem);
      return null; // the main-thread path reuses the same checked bytes: no second request
    }
  })();
  return pool;
}

/** One detector worker, given its own copy of the checked model; joins `slots` once it is ready. */
function startWorker(bytes: ArrayBuffer, plan: ReturnType<typeof ortPlanForWorkers>, slots: Slot[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./detectorWorker.ts', import.meta.url), { type: 'module' });
    const slot: Slot = { worker, busy: false, queue: [], looks: 0 };
    worker.onerror = () => reject(new Error('worker failed'));
    worker.onmessage = (event: MessageEvent) => {
      const message = event.data;
      if (message.type === 'ready') { recordModelLoad('yolox-tiny', message.loadMs); slots.push(slot); resolve(); return; }
      if (message.type === 'error' && message.id === undefined) { reject(new Error(message.message)); return; }
      const job = pending.get(message.id);
      if (!job) return;
      pending.delete(message.id);
      release(slot);
      if (message.type === 'result') { recordModelRun('yolox-tiny', message.runMs); job.resolve(message.data as Float32Array); }
      else if (message.type === 'found') { recordModelRun('yolox-tiny', message.runMs); job.resolve(message.detections); }
      else if (message.type === 'sharp') job.resolve(message.sharpness);
      else job.reject(new Error(message.message));
    };
    // Each worker keeps its own copy, handed over rather than copied a second time on the way.
    const model = bytes.slice(0);
    worker.postMessage({ type: 'init', model, ort: plan }, [model]);
  });
}

/**
 * The worker is free: it goes straight to the next job waiting for it, its own searches' jobs first, then any job, so
 * two jobs never share a worker by accident and a free worker never sits idle while a job waits.
 */
function release(slot: Slot) {
  const next = slot.queue.shift() ?? waiting.shift();
  slot.busy = Boolean(next);
  next?.(slot);
}

/** Number of photos that can be looked at in parallel right now (1 when running on the main thread). */
export async function detectorParallelism(): Promise<number> {
  return (await startPool())?.length ?? 1;
}

/**
 * Send one job to a free worker (or wait for one), and resolve with its answer. A search's jobs (with `look`) all go to
 * the one worker that holds its picture: the picture is handed to it with the first job and kept there until the search
 * ends (endLook), so it crosses once, without a copy. Copying it into every message held the page for 40-60 ms a time
 * under load (tests/v2-responsive-under-load.spec.ts). A search's jobs run one after another anyway, apart from the
 * sharpness checks at the end: on its one worker 8 of them took about 13 ms and 20 about 28 ms, against 180 and 410 ms
 * spread over two workers with the picture copied into each (and 130 and 310 ms of that copying on the page; Chromium,
 * 2400 × 1600 picture, 29 Nov). A search that ends early (one of its jobs failed) drops its jobs still waiting.
 */
async function inWorker<T>(slots: Slot[], message: Record<string, unknown>, transfer: Transferable[] = [], look?: Look): Promise<T> {
  const bound = look?.slot ?? null;
  if (look?.ended) throw new Error(SEARCH_ENDED);
  const slot = bound
    ? (bound.busy ? await new Promise<Slot>((resolve) => bound.queue.push(resolve)) : bound)
    : slots.find((candidate) => !candidate.busy) ?? await new Promise<Slot>((resolve) => waiting.push(resolve));
  slot.busy = true;
  // A search that ended while this job waited (another of its jobs failed): its picture is gone from the worker, so
  // the job is dropped rather than sent, and the worker goes on to the next job.
  if (look?.ended) { release(slot); throw new Error(SEARCH_ENDED); }
  const id = nextId++;
  // The search's first job takes its picture with it; the worker keeps it for the rest (see detectorWorker.ts).
  const handing = Boolean(look && !look.handedOver && look.picture);
  if (look) message = { ...message, look: look.id, ...(handing ? { picture: look.picture } : {}) };
  if (handing && look?.picture) transfer = [...transfer, look.picture];
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (data: unknown) => void, reject });
    try {
      slot.worker.postMessage({ ...message, id }, transfer);
      if (handing && look) look.handedOver = true;
    } catch (problem) {
      // Not sent (it could not be copied or handed over): the worker is free again and the job fails.
      pending.delete(id);
      release(slot);
      reject(problem instanceof Error ? problem : new Error(String(problem)));
    }
  });
}
const SEARCH_ENDED = 'This subject search has ended.';

type Source = HTMLImageElement | HTMLCanvasElement | ImageBitmap;
const dims = (source: Source) => source instanceof HTMLImageElement ? { w: source.naturalWidth, h: source.naturalHeight } : { w: source.width, h: source.height };

/**
 * The picture as the workers read it: one ImageBitmap per search (never kept between searches, so a canvas drawn again
 * later is never read stale), or null where the workers cannot run. With it, drawing each tile, packing the model's
 * input, reading its answer and measuring sharpness all happen in the workers, and the interface thread only receives
 * the subjects (it held the page for up to 680 ms under load, 27 Nov).
 */
interface Look {
  id: number;
  source: Source;
  slots: Slot[] | null;
  picture: ImageBitmap | null;
  /** The worker that is given the picture and does all of this search's jobs. */
  slot: Slot | null;
  /** Whether the picture has gone to that worker (it is no longer usable here). */
  handedOver: boolean;
  /** The search is over (endLook): its jobs still waiting are dropped, not sent. */
  ended: boolean;
}
let nextLook = 1;
async function prepareLook(source: Source): Promise<Look> {
  const slots = await startPool();
  const id = nextLook++;
  if (!slots || typeof createImageBitmap === 'undefined') return { id, source, slots, picture: null, slot: null, handedOver: false, ended: false };
  const picture = await createImageBitmap(source).catch(() => null);
  if (!picture || slots.length === 0) {
    if (picture && picture !== source) picture.close();
    return { id, source, slots, picture: null, slot: null, handedOver: false, ended: false };
  }
  // The worker with the fewest searches (a free one first), so searches made at the same time spread over the workers.
  const slot = slots.reduce((best, candidate) =>
    candidate.looks < best.looks || (candidate.looks === best.looks && best.busy && !candidate.busy) ? candidate : best);
  slot.looks += 1;
  return { id, source, slots, picture, slot, handedOver: false, ended: false };
}
const endLook = (look: Look) => {
  look.ended = true;
  if (look.picture && !look.handedOver && look.picture !== look.source) look.picture.close();
  if (!look.slot) return;
  look.slot.looks -= 1;
  // The worker lets the picture go, after the jobs already sent to it (which arrive first).
  if (look.handedOver) look.slot.worker.postMessage({ type: 'forget', look: look.id });
};

async function lookIn(look: Look, tile: Box): Promise<Detection[]> {
  const { source, slots } = look;
  // The worker that holds this search's picture draws the tile itself; without one, the tile is drawn here.
  if (slots && look.slot) return inWorker<Detection[]>(slots, { type: 'look', tile }, [], look);
  const scale = tileScale(tile);
  const w = Math.max(1, Math.round(tile.w * scale));
  const h = Math.max(1, Math.round(tile.h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, tile.x, tile.y, tile.w, tile.h, 0, 0, w, h);
  const input = toInput(context.getImageData(0, 0, w, h).data, w, h);
  if (slots) return decodeTile(await inWorker<Float32Array>(slots, { type: 'run', input, size: DETECTOR_MODEL.inputSize }, [input.buffer]), tile);
  const size = DETECTOR_MODEL.inputSize;
  const loaded = await load();
  const results = await loaded.session.run({ [loaded.session.inputNames[0]]: new loaded.ort.Tensor('float32', input, [1, 3, size, size]) });
  const data = results[loaded.session.outputNames[0]]?.data;
  if (!(data instanceof Float32Array)) throw new Error('The subject detector returned an unexpected result.');
  return decodeTile(data, tile);
}

export interface FoundSubject {
  detection: Detection;
  sharpness: number;
  /** Share of the photo the subject covers. */
  coverage: number;
  /** With the optional RF-DETR pack: which detectors found it. Absent when YOLOX ran alone. */
  agreement?: DetectorAgreement;
  /** True when the two detectors disagreed about this subject: a person should look. Never a reason to reject. */
  review?: boolean;
}

/** YOLOX's answer, compared with RF-DETR's when that optional pack is installed (YOLOX alone otherwise). */
async function withTandem(source: Source, yolox: Detection[], signal?: AbortSignal): Promise<Array<Detection & { agreement?: DetectorAgreement; review?: boolean }>> {
  const { rfDetrStatus, tandemWithRfDetr } = await import('./rfDetrDetector');
  if (await rfDetrStatus().catch(() => 'unavailable') !== 'ready') return yolox;
  return tandemWithRfDetr(source, yolox, signal);
}

/**
 * The most likely subject of a photo, and how sharp it is. The whole photo is looked at first; only when nothing clear is found
 * is a big photo searched in tiles, so ordinary photos stay fast. Returns null when no subject is found.
 */
export async function findSubject(source: Source, signal?: AbortSignal): Promise<FoundSubject | null> {
  const { w, h } = dims(source);
  const plan = tilePlan(w, h);
  const look = await prepareLook(source);
  try {
    let detections = await lookIn(look, plan[0]);
    if (!detections.some((d) => d.score >= 0.5)) {
      for (const tile of plan.slice(1)) {
        signal?.throwIfAborted();
        detections = detections.concat(await lookIn(look, tile));
      }
    }
    const merged = await withTandem(source, mergeDetections(detections).filter((d) => d.score >= 0.3), signal);
    const best = merged.sort((a, b) => b.score * Math.sqrt(b.box.w * b.box.h) - a.score * Math.sqrt(a.box.w * a.box.h))[0];
    if (!best) return null;
    const { agreement, review, ...detection } = best;
    return { detection, sharpness: await sharpnessOf(look, best.box), coverage: (best.box.w * best.box.h) / (w * h), ...(agreement ? { agreement, review } : {}) };
  } finally {
    endLook(look);
  }
}

/**
 * The same looking as findSubject (the whole frame, then tiles only when nothing confident was seen, and the RF-DETR
 * tandem when that pack is installed), so it costs the same, but every merged subject rather than only the dominant
 * one, for multi-subject culling (owner decision 6). Ordered like findSubject, so the first entry is the subject
 * findSubject would have returned. At most 8.
 */
export async function findSubjectsSamePass(source: Source, signal?: AbortSignal): Promise<FoundSubject[]> {
  const { w, h } = dims(source);
  const plan = tilePlan(w, h);
  const look = await prepareLook(source);
  try {
  let detections = await lookIn(look, plan[0]);
  if (!detections.some((d) => d.score >= 0.5)) {
    for (const tile of plan.slice(1)) {
      signal?.throwIfAborted();
      detections = detections.concat(await lookIn(look, tile));
    }
  }
  const finite = (d: Detection) => Number.isFinite(d.box.x) && Number.isFinite(d.box.y) && Number.isFinite(d.box.w) && Number.isFinite(d.box.h) && d.box.w > 0 && d.box.h > 0;
  const merged = await withTandem(source, mergeDetections(detections).filter((d) => d.score >= 0.3 && finite(d)), signal);
  const chosen = merged
    .filter(finite)
    .sort((a, b) => b.score * Math.sqrt(b.box.w * b.box.h) - a.score * Math.sqrt(a.box.w * a.box.h))
    .slice(0, 8);
  return await Promise.all(chosen.map(async ({ agreement, review, ...detection }) => ({
    detection,
    sharpness: await sharpnessOf(look, detection.box),
    coverage: (detection.box.w * detection.box.h) / (w * h),
    ...(agreement ? { agreement, review } : {}),
  })));
  } finally {
    endLook(look);
  }
}

/** Sharpness inside the box, measured at a fixed size so a big subject and a small one compare fairly. */
async function sharpnessOf(look: Look, box: Box): Promise<number> {
  // In a worker when one runs, from the same picture the subjects were found in.
  if (look.slots && look.slot) return inWorker<number>(look.slots, { type: 'sharpness', box }, [], look);
  const { w, h } = dims(look.source);
  const crop = sharpnessCrop(w, h, box);
  const canvas = document.createElement('canvas');
  canvas.width = crop.width;
  canvas.height = crop.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return 0;
  context.drawImage(look.source, crop.region.x, crop.region.y, crop.region.w, crop.region.h, 0, 0, canvas.width, canvas.height);
  return boxSharpness(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

/**
 * All independently detected subjects, not just the dominant box. This is
 * local YOLOX inference, NOT identity tracking or species identification.
 * Tile the full image for small/distant birds even if a large bird was found.
 * Caller must bind results to a verified original SHA and discard on switch.
 */
export async function findSubjects(source: Source, signal?: AbortSignal): Promise<FoundSubject[]> {
  signal?.throwIfAborted();
  const { w, h } = dims(source);
  if (!(w > 0 && h > 0)) return [];
  const plan = tilePlan(w, h);
  const look = await prepareLook(source);
  try {
  const detections: Detection[] = [];
  for (const tile of plan) {
    signal?.throwIfAborted();
    detections.push(...await lookIn(look, tile));
    signal?.throwIfAborted();
  }
  const inside = (d: Detection) => d.score >= 0.5 && Number.isFinite(d.box.x) && Number.isFinite(d.box.y) &&
    Number.isFinite(d.box.w) && Number.isFinite(d.box.h) && d.box.w > 0 && d.box.h > 0 &&
    d.box.x >= 0 && d.box.y >= 0 && d.box.x + d.box.w <= w && d.box.y + d.box.h <= h;
  // Every subject is kept separately (two birds stay two). With RF-DETR installed, both detectors' subjects are joined.
  const yolox = mergeDetections(detections).filter(inside);
  signal?.throwIfAborted();
  const chosen = (await withTandem(source, yolox, signal))
    .filter(inside)
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);
  return await Promise.all(chosen.map(async ({ agreement, review, ...detection }) => ({
    detection,
    sharpness: await sharpnessOf(look, detection.box),
    coverage: (detection.box.w * detection.box.h) / (w * h),
    ...(agreement ? { agreement, review } : {}),
  })));
  } finally {
    endLook(look);
  }
}

/** The checked detector bytes (a signed same-contract update first), for the culling workers (cullObservationPool.ts). */
export const verifiedDetectorModel = verifiedModel;
