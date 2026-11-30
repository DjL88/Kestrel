import { WASM_SIMD_MESSAGE, wasmSimdSupported, type WasmSensorMode } from './wasiShim';

/**
 * InFlight's RAW pipeline in the browser: the same Rust code as the desktop app (crates/kestrel-raw), compiled to
 * WebAssembly and run in a Web Worker. Like the bundled models, the binary is found with a glob, so a checkout without
 * it (AI Studio may omit large binaries) still builds and simply keeps showing embedded previews.
 */
const assets: Record<string, string> = (() => {
  // Vite replaces this call at build time. Outside Vite (unit tests under Node) it doesn't exist: no decoder there.
  try {
    return import.meta.glob('../assets/wasm/*.wasm', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
  } catch {
    return {};
  }
})();
const wasmUrl = assets['../assets/wasm/kestrel_raw.wasm'] ?? null;

/**
 * Whether this build of the web app carries the RAW decoder. It needs WebAssembly SIMD (Safari 16.4 and later); a browser
 * without it is still offered the decoder, and every develop is refused with a plain message (which says what the
 * browser lacks), so the reason is shown rather than a silent fallback or a slower build.
 */
export const webRawAvailable = () => wasmUrl !== null && typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';

type Reply = { type: 'developed'; id: number; jpeg: ArrayBuffer } | { type: 'developed16'; id: number; picture: ArrayBuffer; fullSize?: { width: number; height: number } | null } | { type: 'mode'; id: number; mode: WasmSensorMode } | { type: 'error'; id: number; message: string };

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
// One file at a time: a 45-megapixel frame needs several hundred megabytes while it develops.
let queue: Promise<unknown> = Promise.resolve();

function ensureWorker(): Worker {
  if (worker) return worker;
  const started = new Worker(new URL('./rawWasmWorker.ts', import.meta.url), { type: 'module' });
  started.onmessage = (event: MessageEvent<Reply>) => {
    const pending = waiting.get(event.data.id);
    if (!pending) return;
    waiting.delete(event.data.id);
    if (event.data.type === 'error') pending.reject(new Error(event.data.message));
    else pending.resolve(event.data);
  };
  started.onerror = (event) => {
    // The worker itself died (for example, out of memory): fail what was waiting and start afresh next time.
    event.preventDefault();
    if (worker !== started) return; // already stopped and replaced
    for (const pending of waiting.values()) pending.reject(new Error('The RAW decoder ran out of room for this file. InFlight keeps using the preview stored in the file.'));
    waiting.clear();
    started.terminate();
    if (worker === started) worker = null;
  };
  worker = started;
  return started;
}

/** A develop that ran past its time limit: the decoder was stopped, so later files start on a fresh one. */
export class RawDevelopTimedOut extends Error {
  constructor() {
    super('The RAW decoder took too long with this file and was stopped.');
    this.name = 'RawDevelopTimedOut';
  }
}

/** A develop stopped on purpose, to let more urgent work (the photo the person is looking at closely) go first. */
export class RawDevelopStopped extends Error {
  constructor() {
    super('The RAW decoder was stopped to let more urgent work go first.');
    this.name = 'RawDevelopStopped';
  }
}

/**
 * Stop the develop running now (and any waiting) so more urgent work can start on a fresh decoder. Each is rejected
 * with `RawDevelopStopped`; its caller decides whether to try again later.
 */
export function stopRawDevelop(): void {
  if (waiting.size > 0) stopWorker(new RawDevelopStopped());
}

/**
 * Stop the decoder now: what it is working on is rejected with `error`, and the next request starts a fresh worker.
 * A stalled or very slow file would otherwise hold the one-at-a-time queue for every later file.
 */
function stopWorker(error: Error) {
  const stopped = worker;
  worker = null;
  stopped?.terminate();
  const pending = [...waiting.values()];
  waiting.clear();
  for (const wait of pending) wait.reject(error);
}

export interface RawAskOptions {
  /** Time allowed once the decoder starts this file; time spent waiting behind other files does not count. */
  timeoutMs?: number;
}

function ask(message: Record<string, unknown>, transfer: Transferable[], options: RawAskOptions = {}): Promise<Reply> {
  const run = () => new Promise<Reply>((resolve, reject) => {
    if (!wasmUrl) { reject(new Error('This build cannot develop RAW files in the browser.')); return; }
    if (!wasmSimdSupported()) { reject(new Error(WASM_SIMD_MESSAGE)); return; }
    const id = (nextId += 1);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = () => { if (timer) { clearTimeout(timer); timer = null; } };
    waiting.set(id, { resolve: (reply) => { done(); resolve(reply); }, reject: (error) => { done(); reject(error); } });
    ensureWorker().postMessage({ ...message, id, url: new URL(wasmUrl, location.href).href }, transfer);
    const limit = options.timeoutMs;
    if (limit !== undefined && Number.isFinite(limit) && limit > 0) {
      timer = setTimeout(() => { timer = null; if (waiting.has(id)) stopWorker(new RawDevelopTimedOut()); }, limit);
    }
  });
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Develop a RAW file's sensor data to a full-size JPEG in the browser. Rejects with a plain message. */
export async function developRawInBrowser(file: Blob): Promise<Blob> {
  const bytes = await file.arrayBuffer();
  const reply = await ask({ type: 'develop', bytes }, [bytes]);
  if (reply.type !== 'developed') throw new Error('This RAW file could not be developed.');
  return new Blob([reply.jpeg], { type: 'image/jpeg' });
}

/**
 * Develop a RAW file to its full-size 16-bit picture in the browser (see `parseRgb16`). Rejects with a plain message.
 * With `timeoutMs`, a develop still running that long after it started is stopped (`RawDevelopTimedOut`).
 */
export async function developRaw16InBrowser(file: Blob, options: RawAskOptions = {}): Promise<ArrayBuffer> {
  const bytes = await file.arrayBuffer();
  const reply = await ask({ type: 'develop16', bytes }, [bytes], options);
  if (reply.type !== 'developed16') throw new Error('This RAW file could not be developed.');
  return reply.picture;
}

/**
 * The same 16-bit picture at half the sensor's width and height (about 4,100 px across on a 45-megapixel frame), for
 * editing copies that are shrunk to a few thousand pixels anyway: each 2 × 2 sensor block becomes one pixel, then the
 * same As shot develop runs (camera look, lens geometry, noise reduction and capture sharpening for that size), so it
 * looks like the full develop shrunk by half, several times faster and with less memory. Same layout as
 * `developRaw16InBrowser` (read the size from the picture: sensors the half-size develop doesn't cover come back at full
 * size), same queue, and the same `timeoutMs` behaviour: a develop still running that long after it started is stopped
 * (`RawDevelopTimedOut`) and the next file gets a fresh decoder. Detail views and exports keep the full develop. Also
 * gives the full develop's size (`fullSize`), so the app can say the original's real size without developing it.
 */
export async function developRaw16HalfInBrowser(file: Blob, options: RawAskOptions = {}): Promise<HalfDevelopInBrowser> {
  const bytes = await file.arrayBuffer();
  const reply = await ask({ type: 'develop16half', bytes }, [bytes], options);
  if (reply.type !== 'developed16') throw new Error('This RAW file could not be developed.');
  return { picture: reply.picture, fullSize: reply.fullSize ?? null };
}

/** A half-size develop for the page: the picture (`parseRgb16` layout) and the full develop's size. */
export interface HalfDevelopInBrowser {
  picture: ArrayBuffer;
  /** Width and height of the full develop of this file, turned as the camera was held (null only from an old decoder). */
  fullSize: { width: number; height: number } | null;
}

/** Inspect the file header and propagate unavailable or failed inspections. */
export async function inspectSensorModeInBrowser(file: Blob, prefixBytes: number): Promise<WasmSensorMode> {
  const prefix = await file.slice(0, prefixBytes).arrayBuffer();
  const reply = await ask({ type: 'mode', prefix, fileLength: file.size }, [prefix]);
  if (reply.type !== 'mode') throw new Error('The RAW decoder could not inspect the file header.');
  return reply.mode;
}

/** Best-effort Nikon label for the review UI. */
export async function sensorModeInBrowser(file: Blob, prefixBytes: number): Promise<WasmSensorMode> {
  try {
    return await inspectSensorModeInBrowser(file, prefixBytes);
  } catch {
    return 'other';
  }
}
