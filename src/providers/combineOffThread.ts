import {
  combineFits, combineRefusal, combineWarnings, keptPercent, rgb16ToRgba16, rgba16ToRgb16, rgba8ToRgba16,
  type CombineHow, type CombineRefusal, type CombineWarningItem,
} from '../core/combinePhotos';
import { focalPxFrom35mm, stitchPanorama, type PanoSource } from '../core/panorama';
import { frameSource, stackFocus } from '../core/focusStack';
import { panoramaRecipe, type PanoramaRecipe } from '../core/panoramaRecipe';
import { focusStackRecipe, type FocusStackRecipe } from '../core/focusStackRecipe';
import { encodePng16, provePng } from '../core/png16';

/**
 * Combines several photos into one new 16-bit PNG (a panorama or a focus stack) in a Web Worker, so the app keeps
 * responding. The pure stitcher and stacker do the work (src/core/panorama.ts, src/core/focusStack.ts, reused from V2);
 * this adapter decodes each frame at its full size, checks the whole fits the device, runs one of them, writes the PNG
 * and reads its header back. A frame is either an original's own bytes (decoded here, turned as the camera was held) or
 * a RAW's full-size 16-bit develop from its sensor data. Nothing is ever made smaller, and nothing is filled in.
 *
 * Where a Worker is missing or the worker stops, the same work runs on this thread and `onMainThread` says so. Stop
 * ends the worker outright.
 */

export type CombineFrame =
  /** An original's own file (JPEG, PNG, WebP, AVIF). */
  | { kind: 'picture'; blob: Blob }
  /** A RAW's full-size develop in the decoder's layout: u32 width, u32 height, then RGB samples (u16), little-endian. */
  | { kind: 'rgb16'; buffer: ArrayBuffer };

export interface CombineSourceRef { id: string; name: string; key: string }

export interface CombineRequest {
  how: CombineHow;
  frames: CombineFrame[];
  sources: CombineSourceRef[];
  /** Each frame's 35 mm equivalent focal length when the camera recorded it (panorama only). */
  focal35mm?: (number | null | undefined)[];
  /** The largest picture this device can draw (exportLimits.ts `maxCanvasPixels`). */
  devicePixels: number;
  createdAt: number;
}

export type CombineStage = 'reading' | 'matching' | 'aligning' | 'blending' | 'saving';

export type CombineOutcome =
  | {
    ok: true;
    png: Blob;
    width: number;
    height: number;
    /** 16 when every frame was a 16-bit RAW develop; 8 otherwise (the PNG is still 16-bit: a blend keeps more than 8 bits). */
    sourceBits: 8 | 16;
    recipe: PanoramaRecipe | FocusStackRecipe;
    /** Panorama only: how much of the stitched outline real pixels cover, 1 to 100. */
    keptPercent?: number;
    warnings: CombineWarningItem[];
  }
  | { ok: false; refusal: CombineRefusal };

export type CombineMessage =
  | { type: 'progress'; share: number; stage: CombineStage }
  | { type: 'result'; outcome: CombineOutcome }
  | { type: 'error'; message: string };

/** Width and height from the head of a develop in the decoder's layout (u32 width, u32 height, little-endian). */
function rgb16Size(buffer: ArrayBuffer): { width: number; height: number } | null {
  if (buffer.byteLength < 8) return null;
  const view = new DataView(buffer);
  const width = view.getUint32(0, true), height = view.getUint32(4, true);
  return width > 0 && height > 0 ? { width, height } : null;
}

type Rgba = { width: number; height: number; data: Uint8ClampedArray | Uint16Array; bits: 8 | 16 };

function canvasOf(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  return canvas;
}

/** A frame's full-size RGBA. The size is read first, so the device check can refuse before every frame is decoded. */
async function openFrame(frame: CombineFrame): Promise<{ width: number; height: number; read: () => Promise<Rgba> }> {
  if (frame.kind === 'rgb16') {
    const size = rgb16Size(frame.buffer);
    if (!size || frame.buffer.byteLength !== 8 + size.width * size.height * 6) throw new Error('unreadable');
    return {
      ...size,
      read: async () => ({ ...size, bits: 16, data: rgb16ToRgba16(new Uint16Array(frame.buffer, 8, size.width * size.height * 3), size.width, size.height) }),
    };
  }
  const bitmap = await createImageBitmap(frame.blob, { imageOrientation: 'from-image' });
  const { width, height } = bitmap;
  return {
    width, height,
    read: async () => {
      try {
        const canvas = canvasOf(width, height);
        const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
        if (!context) throw new Error('unreadable');
        context.drawImage(bitmap, 0, 0);
        const data = context.getImageData(0, 0, width, height).data;
        canvas.width = 1; canvas.height = 1; // let the canvas go before the next frame
        return { width, height, bits: 8, data };
      } finally {
        bitmap.close();
      }
    },
  };
}

const aborted = (signal?: AbortSignal) => { if (signal?.aborted) throw signal.reason ?? new DOMException('Stopped.', 'AbortError'); };

/** The whole job, on whichever thread runs it. The unit tests and the worker call it directly. */
export async function runCombine(
  request: CombineRequest, onProgress: (share: number, stage: CombineStage) => void = () => undefined, signal?: AbortSignal,
): Promise<CombineOutcome> {
  const n = request.frames.length;
  onProgress(0, 'reading');
  // Sizes first: every frame the same size, and the whole within the device, before anything large is decoded.
  const opened: Awaited<ReturnType<typeof openFrame>>[] = [];
  for (let i = 0; i < n; i += 1) {
    aborted(signal);
    try { opened.push(await openFrame(request.frames[i])); }
    catch { return { ok: false, refusal: { reason: 'unreadable', frameNumber: i + 1 } }; }
  }
  const { width, height } = opened[0];
  if (opened.some((frame) => frame.width !== width || frame.height !== height)) return { ok: false, refusal: { reason: 'size-mismatch' } };
  if (!combineFits(width, height, n, request.devicePixels)) return { ok: false, refusal: { reason: 'too-large' } };
  const frames: Rgba[] = [];
  for (let i = 0; i < n; i += 1) {
    aborted(signal);
    try { frames.push(await opened[i].read()); }
    catch { return { ok: false, refusal: { reason: 'unreadable', frameNumber: i + 1 } }; }
    onProgress((0.2 * (i + 1)) / n, 'reading');
  }
  // A RAW develop beside a JPEG: the 8-bit frames are widened, so both are read the same way (no precision is claimed).
  const mixed = frames.some((f) => f.bits === 16) && frames.some((f) => f.bits === 8);
  const sourceBits: 8 | 16 = frames.every((f) => f.bits === 16) ? 16 : 8;
  const even = mixed ? frames.map((f) => (f.bits === 8 ? { ...f, bits: 16 as const, data: rgba8ToRgba16(f.data as Uint8ClampedArray) } : f)) : frames;
  const refs = request.sources.map((s) => ({ frameId: s.id, stableKey: s.key, filename: s.name }));
  const picture = request.frames.some((f) => f.kind === 'rgb16') ? 'raw-develop' as const : 'original' as const;
  const work = (share: number, stage: CombineStage) => onProgress(0.2 + 0.7 * share, stage);

  let rgb: Uint16Array;
  let outWidth: number, outHeight: number;
  let recipe: PanoramaRecipe | FocusStackRecipe;
  let kept: number | undefined;
  let warnings: CombineWarningItem[];
  if (request.how === 'panorama') {
    const focals = request.focal35mm ?? [];
    const first = focals[0];
    const same = typeof first === 'number' && focals.length === n && focals.every((f) => typeof f === 'number' && Math.abs(f - first) <= first * 0.02);
    const sources: PanoSource[] = even.map((f) => ({ width: f.width, height: f.height, data: f.data, bits: f.bits }));
    const result = await stitchPanorama(sources, {
      focalPx: same ? focalPxFrom35mm(first, width, height) : null, maxOutputPixels: request.devicePixels, signal,
      onProgress: (done, total, stage) => work(total > 0 ? done / total : 0, stage === 'blending' ? 'blending' : 'matching'),
    });
    if (!result.ok) return { ok: false, refusal: combineRefusal(result) };
    rgb = result.data; outWidth = result.width; outHeight = result.height;
    recipe = panoramaRecipe(result, refs, picture, request.createdAt);
    kept = keptPercent(result.crop);
    warnings = combineWarnings(result.warnings);
  } else {
    const result = await stackFocus(even.map((f) => frameSource(f)), {
      signal, maxWorkingBytes: 192 * 1024 * 1024,
      onProgress: (done, total, stage) => work(total > 0 ? done / total : 0, stage === 'blending' ? 'blending' : stage === 'aligning' ? 'aligning' : 'reading'),
    });
    if (!result.ok) return { ok: false, refusal: combineRefusal(result) };
    rgb = rgba16ToRgb16(result.data, result.width, result.height); outWidth = result.width; outHeight = result.height;
    recipe = focusStackRecipe(result, refs, picture, request.createdAt);
    warnings = combineWarnings(result.warnings);
  }
  frames.length = 0;
  aborted(signal);
  onProgress(0.92, 'saving');
  const png = await encodePng16({ width: outWidth, height: outHeight, data: rgb });
  aborted(signal);
  // Read the written header back: a 16-bit RGB PNG of exactly this size, or nothing is added.
  const proof = provePng(new Uint8Array(await png.arrayBuffer()));
  if (proof.bitDepth !== 16 || proof.colourType !== 2 || proof.width !== outWidth || proof.height !== outHeight) throw new Error('The new photo could not be written.');
  onProgress(1, 'saving');
  return { ok: true, png, width: outWidth, height: outHeight, sourceBits, recipe, ...(kept !== undefined ? { keptPercent: kept } : {}), warnings };
}

/** The part of `Worker` used here, so tests can stand in a fake. */
export interface CombineWorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

function startCombineWorker(): CombineWorkerLike {
  if (typeof Worker === 'undefined') throw new Error('Background work is not available here.');
  return new Worker(new URL('./combineWorker.ts', import.meta.url), { type: 'module' }) as unknown as CombineWorkerLike;
}

export interface CombineRunOptions {
  signal?: AbortSignal;
  onProgress?: (share: number, stage: CombineStage) => void;
  createWorker?: () => CombineWorkerLike;
}

/** Combine in a worker when possible. `onMainThread` is true when it had to run here. */
export async function combineOffThread(request: CombineRequest, options: CombineRunOptions = {}): Promise<{ outcome: CombineOutcome; onMainThread: boolean }> {
  const { signal, onProgress, createWorker = startCombineWorker } = options;
  aborted(signal);
  const here = async () => ({ outcome: await runCombine(request, onProgress, signal), onMainThread: true });
  let worker: CombineWorkerLike;
  try { worker = createWorker(); } catch { return here(); }
  const moved = request.frames.flatMap((frame) => (frame.kind === 'rgb16' ? [frame.buffer] : []));
  const answer = await new Promise<{ outcome: CombineOutcome } | { lost: true } | { stopped: unknown } | { error: string }>((resolve) => {
    const onAbort = () => { worker.terminate(); resolve({ stopped: signal!.reason }); };
    signal?.addEventListener('abort', onAbort, { once: true });
    const finish = (value: Parameters<typeof resolve>[0]) => { signal?.removeEventListener('abort', onAbort); worker.terminate(); resolve(value); };
    worker.onmessage = (event) => {
      const message = event.data as CombineMessage;
      if (message.type === 'progress') onProgress?.(message.share, message.stage);
      else if (message.type === 'result') finish({ outcome: message.outcome });
      else finish({ error: message.message });
    };
    worker.onerror = () => finish({ lost: true });
    // A RAW develop's pixels move to the worker (never two full-size copies at once); an original's file is only referred to.
    try { worker.postMessage(request, moved); }
    catch { finish({ lost: true }); }
  });
  if ('stopped' in answer) throw answer.stopped ?? new DOMException('Stopped.', 'AbortError');
  if ('error' in answer) throw new Error(answer.error);
  // Lost before it finished: run here, unless the develops already moved to the worker (then it did not finish).
  if ('lost' in answer) {
    aborted(signal);
    if (moved.some((buffer) => buffer.byteLength === 0)) throw new Error('The background work stopped.');
    return here();
  }
  return { outcome: answer.outcome, onMainThread: false };
}
