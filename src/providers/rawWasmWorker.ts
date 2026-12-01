/**
 * Develops RAW files with InFlight's own pipeline (crates/kestrel-raw, compiled to WebAssembly) off the interface thread,
 * so the web app develops sensor data like the desktop app does. One file at a time. Messages:
 *   in  { type: 'develop', id, url, bytes }           out { type: 'developed', id, jpeg } or { type: 'error', id, message }
 *   in  { type: 'develop16', id, url, bytes }         out { type: 'developed16', id, picture } or { type: 'error', id, message }
 *   in  { type: 'develop16half', id, url, bytes }     out { type: 'developed16', id, picture, fullSize } or { type: 'error', id, message }
 *   in  { type: 'develop16recovery', id, url, bytes, ev, half }  out { type: 'developed16', id, picture, fullSize } or { type: 'error', id, message }
 *   in  { type: 'develop16recoveryfrom', id, url, bytes, ev, picture, settings }  out { type: 'developed16', id, picture, fullSize } or { type: 'error', id, message }
 *   in  { type: 'recoveryOffset', id, url, bytes }    out { type: 'offset', id, ev }       or { type: 'error', id, message }
 *   in  { type: 'mode', id, url, prefix, fileLength } out { type: 'mode', id, mode }      or { type: 'error', id, message }
 *   in  { type: 'as-shot', id, url, bytes }           out { type: 'as-shot', id, white } (white null when the file gives none)
 *   in  { type: 'region-open', id, url, key, bytes, settings }  out { type: 'region-opened', id, settings, size }
 *   in  { type: 'region', id, url, key, x, y, width, height }   out { type: 'region', id, picture, x, y }
 *   in  { type: 'region-close', id, url }                       out { type: 'region-closed', id }
 * A photo opened for regions stays open (and this instance is kept) until it is closed or another is opened.
 * After a failure that stopped the module, the next request starts a fresh instance.
 */
import { instantiateRawWasm, WASM_SIMD_MESSAGE, wasmSimdSupported, type RawWasm } from './wasiShim';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

let compiled: Promise<WebAssembly.Module> | null = null;
/** Above this, the instance is dropped after a develop and the next file gets a fresh one (the compiled module is kept). */
const RECYCLE_ABOVE_BYTES = 256 * 1024 * 1024;
let instance: RawWasm | null = null;
/** The photo open for regions on this instance (`region-open`), by the caller's key. */
let openKey: string | null = null;

async function decoder(url: string): Promise<RawWasm> {
  if (instance) return instance;
  // Checked here too, so a compile error never stands in for the plain reason.
  if (!wasmSimdSupported()) throw new Error(WASM_SIMD_MESSAGE);
  compiled ??= fetch(url).then(async (response) => {
    if (!response.ok) throw new Error('The RAW decoder could not be loaded.');
    return WebAssembly.compile(await response.arrayBuffer());
  }).catch((error) => { compiled = null; throw error; });
  instance = await instantiateRawWasm(await compiled);
  return instance;
}

scope.onmessage = async (event: MessageEvent) => {
  const message = event.data;
  try {
    const raw = await decoder(message.url);
    if (message.type === 'develop') {
      const jpeg = raw.develop(new Uint8Array(message.bytes as ArrayBuffer));
      // WebAssembly memory never shrinks: after a big frame, let this instance go so the memory is given back.
      if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) instance = null;
      scope.postMessage({ type: 'developed', id: message.id, jpeg: jpeg.buffer }, [jpeg.buffer]);
    } else if (message.type === 'develop16' || message.type === 'develop16half') {
      const bytes = new Uint8Array(message.bytes as ArrayBuffer);
      const half = message.type === 'develop16half' ? raw.develop16Half(bytes) : null;
      const picture = half ? half.picture : raw.develop16(bytes);
      if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES && openKey === null) instance = null;
      const settings = half?.settings ? half.settings.slice().buffer : null;
      scope.postMessage({ type: 'developed16', id: message.id, picture: picture.buffer, ...(half ? { fullSize: half.fullSize, settings } : {}) },
        settings ? [picture.buffer, settings] : [picture.buffer]);
    } else if (message.type === 'region-open') {
      openKey = null;
      if (!raw.canRegion()) throw new Error('This build develops the whole picture for the detail view.');
      const kept = raw.regionOpen(new Uint8Array(message.bytes as ArrayBuffer), new Uint8Array(message.settings as ArrayBuffer));
      openKey = String(message.key);
      scope.postMessage({ type: 'region-opened', id: message.id, settings: kept.buffer, size: raw.regionSize() }, [kept.buffer]);
    } else if (message.type === 'region') {
      if (openKey !== String(message.key)) throw new Error('This photo is no longer open for the detail view.');
      const got = raw.region(message.x, message.y, message.width, message.height);
      scope.postMessage({ type: 'region', id: message.id, picture: got.picture.buffer, x: got.x, y: got.y }, [got.picture.buffer]);
    } else if (message.type === 'region-close') {
      raw.regionClose();
      openKey = null;
      if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) instance = null;
      scope.postMessage({ type: 'region-closed', id: message.id });
    } else if (message.type === 'as-shot') {
      scope.postMessage({ type: 'as-shot', id: message.id, white: raw.asShotWhite(new Uint8Array(message.bytes as ArrayBuffer)) });
    } else if (message.type === 'develop16recovery') {
      // The recovery develop (src/core/highlightRecovery.ts): half size for editing copies, full size for exports and 100%.
      const developed = raw.develop16Recovery(new Uint8Array(message.bytes as ArrayBuffer), Number(message.ev), message.half === true);
      if (!developed) throw new Error('This build of the RAW decoder cannot bring highlights back.');
      if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) instance = null;
      scope.postMessage({ type: 'developed16', id: message.id, picture: developed.picture.buffer, fullSize: developed.fullSize }, [developed.picture.buffer]);
    } else if (message.type === 'develop16recoveryfrom') {
      // The half-size recovery from the default half develop the page kept and its look: one develop instead of two.
      const developed = raw.develop16RecoveryFrom(new Uint8Array(message.bytes as ArrayBuffer), Number(message.ev),
        new Uint8Array(message.picture as ArrayBuffer), new Uint8Array(message.settings as ArrayBuffer));
      if (!developed) throw new Error('This build of the RAW decoder cannot bring highlights back.');
      if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) instance = null;
      scope.postMessage({ type: 'developed16', id: message.id, picture: developed.picture.buffer, fullSize: developed.fullSize }, [developed.picture.buffer]);
    } else if (message.type === 'recoveryOffset') {
      const ev = raw.recoveryOffset(new Uint8Array(message.bytes as ArrayBuffer));
      if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) instance = null;
      scope.postMessage({ type: 'offset', id: message.id, ev });
    } else if (message.type === 'mode') {
      scope.postMessage({ type: 'mode', id: message.id, mode: raw.sensorMode(new Uint8Array(message.prefix as ArrayBuffer), message.fileLength) });
    }
  } catch (problem) {
    // The module may be in a broken state after a trap; never reuse it.
    if (problem instanceof WebAssembly.RuntimeError || (problem instanceof Error && problem.cause instanceof WebAssembly.RuntimeError)) instance = null;
    scope.postMessage({ type: 'error', id: message.id, message: problem instanceof Error ? problem.message : 'This RAW file could not be read.' });
  }
};
