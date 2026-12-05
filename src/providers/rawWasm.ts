import { RawDevelopPool, type DecoderWorker } from './rawDevelopPool';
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

type Reply = { type: 'developed'; id: number; jpeg: ArrayBuffer }
  | { type: 'developed16'; id: number; picture: ArrayBuffer; fullSize?: { width: number; height: number } | null; settings?: ArrayBuffer | null }
  | { type: 'region-opened'; id: number; settings: ArrayBuffer; size: { width: number; height: number } }
  | { type: 'region'; id: number; picture: ArrayBuffer; x: number; y: number }
  | { type: 'region-closed'; id: number }
  | { type: 'as-shot'; id: number; white: { kelvin: number; duv: number } | null }
  | { type: 'mode'; id: number; mode: WasmSensorMode } | { type: 'offset'; id: number; ev: number | null } | { type: 'error'; id: number; message: string };

/**
 * The decoder workers (rawDevelopPool.ts). One by default, as before: a 45-megapixel frame needs about 1.6 GB while it
 * develops (measured, src/core/v3LaneBudget.ts LANE_COSTS). A caller that has checked the cores and memory (V3's develop
 * pool, engine.ts) may allow more side by side with `setRawDevelopWorkers`; each file still develops on one worker.
 */
const pool = new RawDevelopPool(
  () => new Worker(new URL('./rawWasmWorker.ts', import.meta.url), { type: 'module' }) as unknown as DecoderWorker,
  {
    died: () => new Error('The RAW decoder ran out of room for this file. InFlight keeps using the preview stored in the file.'),
    timedOut: () => new RawDevelopTimedOut(),
  },
);

/** RAW develops allowed side by side from now on (at least 1). A running develop is never stopped. */
export const setRawDevelopWorkers = (count: number) => pool.resize(count);
/** RAW develops allowed side by side now. */
export const rawDevelopWorkers = () => pool.capacity();

/** A develop that ran past its time limit: its decoder was stopped, so later files start on a fresh one. */
export class RawDevelopTimedOut extends Error {
  constructor() {
    super('The RAW decoder took too long with this file and was stopped.');
    this.name = 'RawDevelopTimedOut';
  }
}

export interface RawAskOptions {
  /** Time allowed once the decoder starts this file; time spent waiting behind other files does not count. */
  timeoutMs?: number;
  /** Work running ahead of the person: on the decoder's one background worker (rawDevelopPool.ts). */
  background?: boolean;
  /** Who is waiting for a free worker: the photo on screen goes ahead of exports, without starving them (rawDevelopPool.ts). */
  priority?: 'view' | 'normal' | 'export';
}

async function ask(message: Record<string, unknown>, transfer: Transferable[], options: RawAskOptions = {}): Promise<Reply> {
  if (!wasmUrl) throw new Error('This build cannot develop RAW files in the browser.');
  if (!wasmSimdSupported()) throw new Error(WASM_SIMD_MESSAGE);
  return await pool.ask({ ...message, url: new URL(wasmUrl, location.href).href }, transfer, options) as unknown as Reply;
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
  return { picture: reply.picture, fullSize: reply.fullSize ?? null, settings: reply.settings ?? null };
}

/**
 * The half-size develop for V3's pipeline, which runs ahead of the person (src/v3/engine/pipelineRunners.ts finds it by
 * this name): the same picture as `developRaw16HalfInBrowser`, on the decoder's one background worker
 * (rawDevelopPool.ts), so an edit, an export or the photo on screen never waits behind it.
 */
export async function developRawHalfInBrowser(file: Blob, options: { signal?: AbortSignal } = {}): Promise<HalfDevelopInBrowser> {
  void options;
  return developRaw16HalfInBrowser(file, { background: true });
}

/**
 * The recovery develop (src/core/highlightRecovery.ts): the default develop with its pure-white band refilled from a
 * develop `ev` darker (below 0). `half` for editing copies (same size rules as `developRaw16HalfInBrowser`), else the
 * full size for exports and the 100% view. Same queue and time limit as the other develops.
 */
export async function developRaw16RecoveryInBrowser(file: Blob, ev: number, half: boolean, options: RawAskOptions = {}): Promise<HalfDevelopInBrowser> {
  const bytes = await file.arrayBuffer();
  const reply = await ask({ type: 'develop16recovery', bytes, ev, half }, [bytes], options);
  if (reply.type !== 'developed16') throw new Error('This RAW file could not be developed.');
  // No region-develop settings: the detail view's region develop is the default develop.
  return { picture: reply.picture, fullSize: reply.fullSize ?? null, settings: null };
}

/**
 * The half-size recovery from a default half develop already made (`picture`, as `developRaw16HalfInBrowser` gave it)
 * and its frame `settings` (`HalfDevelopInBrowser.settings`, which carry its camera look): only the darker develop runs, so about half the time, and the same picture bit for bit
 * (crates/kestrel-raw, `develop_rgb16_recovery_from`). Both buffers are handed over (transferred).
 */
export async function developRaw16RecoveryFromInBrowser(file: Blob, ev: number, picture: ArrayBuffer, settings: ArrayBuffer, options: RawAskOptions = {}): Promise<HalfDevelopInBrowser> {
  const bytes = await file.arrayBuffer();
  const reply = await ask({ type: 'develop16recoveryfrom', bytes, ev, picture, settings }, [bytes, picture, settings], options);
  if (reply.type !== 'developed16') throw new Error('This RAW file could not be developed.');
  return { picture: reply.picture, fullSize: reply.fullSize ?? null, settings: null };
}

/**
 * How far the recovery develop would lower this RAW's exposure, in EV (0 to -3; 0 = nothing recorded above white), or
 * null when this decoder cannot say. Reads the sensor data once, on the background worker.
 */
export async function recoveryOffsetInBrowser(file: Blob, options: RawAskOptions = {}): Promise<number | null> {
  const bytes = await file.arrayBuffer();
  const reply = await ask({ type: 'recoveryOffset', bytes }, [bytes], { background: true, ...options });
  if (reply.type !== 'offset') throw new Error('This RAW file could not be read.');
  return reply.ev;
}

/** A half-size develop for the page: the picture (`parseRgb16` layout) and the full develop's size. */
export interface HalfDevelopInBrowser {
  picture: ArrayBuffer;
  /** Width and height of the full develop of this file, turned as the camera was held (null only from an old decoder). */
  fullSize: { width: number; height: number } | null;
  /** The frame settings for the 100% view's region develop (`openRegionDevelop`); null when the region develop doesn't apply. */
  settings: ArrayBuffer | null;
}

/**
 * The 100% view's decoder: its own worker, so a photo opened for regions stays open between pans and never waits
 * behind imports or exports (src/v3/engine/regionDetail.ts).
 */
const detailPool = new RawDevelopPool(
  () => new Worker(new URL('./rawWasmWorker.ts', import.meta.url), { type: 'module' }) as unknown as DecoderWorker,
  {
    died: () => new Error('The RAW decoder ran out of room for this part of the photo.'),
    timedOut: () => new RawDevelopTimedOut(),
  },
);

async function askDetail(message: Record<string, unknown>, transfer: Transferable[], options: RawAskOptions = {}): Promise<Reply> {
  if (!wasmUrl) throw new Error('This build cannot develop RAW files in the browser.');
  if (!wasmSimdSupported()) throw new Error(WASM_SIMD_MESSAGE);
  return await detailPool.ask({ ...message, url: new URL(wasmUrl, location.href).href }, transfer, options) as unknown as Reply;
}

/**
 * Open a RAW for the 100% view's region develop: decoded once and kept on the detail decoder under `key` (one photo at a
 * time). `settings` come from the half develop (`HalfDevelopInBrowser.settings`); the reply gives them back with the
 * frame's noise to keep for next time, and the upright full size. Rejects in plain words where it doesn't apply.
 */
export async function openRegionDevelop(key: string, file: Blob, settings: ArrayBuffer, options: RawAskOptions = {}): Promise<{ settings: ArrayBuffer; size: { width: number; height: number } }> {
  const bytes = await file.arrayBuffer();
  const copy = settings.slice(0);
  const reply = await askDetail({ type: 'region-open', key, bytes, settings: copy }, [bytes, copy], options);
  if (reply.type !== 'region-opened') throw new Error('This RAW file could not be opened for the detail view.');
  return { settings: reply.settings, size: reply.size };
}

/**
 * One region of the open photo's full-size develop (`openRegionDevelop` with the same key): the picture (`parseRgb16`
 * layout) and where its top-left sits on the upright full-size picture. Rejects when that photo is no longer open.
 */
export async function developRegionInBrowser(key: string, rect: { x: number; y: number; width: number; height: number }, options: RawAskOptions = {}): Promise<{ picture: ArrayBuffer; x: number; y: number }> {
  const reply = await askDetail({ type: 'region', key, ...rect }, [], options);
  if (reply.type !== 'region') throw new Error('This part of the photo could not be developed.');
  return { picture: reply.picture, x: reply.x, y: reply.y };
}

/** Let the 100% view's open photo go (its sensor data is the largest thing the detail decoder keeps). */
export async function closeRegionDevelop(): Promise<void> {
  if (!wasmUrl) return;
  await askDetail({ type: 'region-close' }, []).catch(() => undefined);
}

/**
 * The camera's as-shot white balance of a RAW file, in kelvin and Duv (crates/kestrel-raw `as_shot_white_of`): an
 * estimate from the file's own white-balance coefficients and colour matrix, read from the metadata without developing
 * (a Nikon High Efficiency NEF is decoded, which takes longer). Null when the file gives none, the build has no decoder
 * or the read failed: the editor then keeps the relative Temperature control. Runs on the background worker.
 */
export async function asShotWhiteInBrowser(file: Blob): Promise<{ kelvin: number; duv: number } | null> {
  if (!webRawAvailable()) return null;
  try {
    const bytes = await file.arrayBuffer();
    const reply = await ask({ type: 'as-shot', bytes }, [bytes], { background: true, timeoutMs: 60_000 });
    return reply.type === 'as-shot' ? reply.white : null;
  } catch {
    return null;
  }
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
