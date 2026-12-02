import { isDevelopRawExtension } from '../core/rawFormats';
import { THUMB, bestTurn } from '../core/orientMatch';
import { proveTiff16 } from '../core/tiff16Proof';
import type { NativeRawMasterRecipe, NativeRawMasterFraming } from '../core/nativeRawMaster';
import { hasNativeRaw, isAndroidShell } from './desktopShell';
import { developRawInBrowser, inspectSensorModeInBrowser, sensorModeInBrowser, webRawAvailable } from './rawWasm';
import { unsupportedRawCompression } from '../core/rawCompression';
import { engineText } from '../i18n/areas/engine';

/** Refuse, in plain words, a RAW whose compression the decoder can't read yet (a JPEG XL DNG), before reading it all. */
async function assertReadableCompression(file: Blob): Promise<void> {
  if (await unsupportedRawCompression(file)) throw new Error(engineText.workspace.rawJpegXl);
}

/** Base64 of a file: the web view's own encoder (FileReader) where there is one, else in slices. Pure enough to test. */
export async function fileBase64(file: Blob, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (typeof FileReader !== 'undefined') {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      const abort = () => reader.abort();
      const cleanup = () => signal?.removeEventListener('abort', abort);
      reader.onloadend = cleanup;
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('This RAW file could not be read.'));
      reader.onabort = () => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      signal?.addEventListener('abort', abort, { once: true });
      try { reader.readAsDataURL(file); } catch (error) { cleanup(); reject(error); }
    });
    return url.slice(url.indexOf(',') + 1);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  let text = '';
  // Slices of a multiple of 3 bytes, so each slice's base64 joins the next without padding in between.
  for (let start = 0; start < bytes.length; start += 0x8000 * 3) {
    text += btoa(String.fromCharCode(...bytes.subarray(start, start + 0x8000 * 3)));
  }
  return text;
}

/**
 * What a native develop command is sent: the file's bytes, or on Android `{ base64 }`. Android's web view cannot send a
 * request body, so Tauri turns a Uint8Array into a JSON array of numbers there, which the command cannot take and which
 * costs over a gigabyte for a large NEF (src-tauri/src/sent_file.rs). The answer comes back as bytes on every platform.
 */
export async function nativeFileArgument(file: Blob, android = isAndroidShell(), signal?: AbortSignal): Promise<Uint8Array | { base64: string }> {
  signal?.throwIfAborted();
  return android ? { base64: await fileBase64(file, signal) } : new Uint8Array(await file.arrayBuffer());
}

/**
 * The largest file Android sends to a native develop. Base64 holds about 2.3 times the file in passing strings (the page's
 * text, the message, the app's copy); above this the develop goes straight to WebAssembly, before anything is read or
 * encoded. Every CC0 sample (up to 61 MB) is well under it.
 */
export const ANDROID_NATIVE_FILE_LIMIT = 160 * 1024 * 1024;

type Invoke = <T>(command: string, argument: Uint8Array | { base64: string }, options?: { headers: Record<string, string> }) => Promise<T>;

/**
 * Send a RAW to a native develop command and return its answer. Rejects (so V3's develop service falls back to
 * WebAssembly) on Android when the file is over `ANDROID_NATIVE_FILE_LIMIT`, without reading it. Testable: rawDevelop.test.ts.
 */
export async function invokeNativeDevelop(
  command: 'develop_raw_rgb16' | 'develop_raw_rgb16_half' | 'develop_raw_rgb16_recovery',
  file: Blob,
  options: { android?: boolean; invoke?: Invoke; headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<ArrayBuffer> {
  options.signal?.throwIfAborted();
  const android = options.android ?? isAndroidShell();
  if (android && file.size > ANDROID_NATIVE_FILE_LIMIT) {
    throw new Error('This RAW file is too large to hand to the phone\'s native develop; it is developed in the page instead.');
  }
  const invoke: Invoke = options.invoke ?? (await import('@tauri-apps/api/core')).invoke;
  const argument = await nativeFileArgument(file, android, options.signal);
  // A slow file read can finish after the caller's deadline. Do not start a decode that has already expired.
  options.signal?.throwIfAborted();
  try {
    return await (options.headers ? invoke<ArrayBuffer>(command, argument, { headers: options.headers }) : invoke<ArrayBuffer>(command, argument));
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'This RAW file could not be developed.');
  }
}

/** Fail closed before allocating/copying a potentially huge RAW file for native decoding. */
export function validateRawExtension(extension: string): string {
  const value = extension.toLowerCase();
  if (!/^[a-z0-9]{2,5}$/.test(value) || !isDevelopRawExtension(value)) {
    throw new Error('This RAW file type is not supported for development. The original is unchanged.');
  }
  return value;
}

/**
 * Developing a RAW file's sensor data. One decoder everywhere (crates/kestrel-raw, Nikon HE/HE* included): linked
 * natively into the desktop app, and the same Rust code compiled to WebAssembly in the browser and on phones and
 * tablets. The operating system's own decoder is only a last resort on a Mac, after InFlight's has failed.
 */
export const canDevelopRaw = () => hasNativeRaw() || webRawAvailable();

/** The 16-bit TIFF master and DNG copies are written by the desktop app only, for now. */
export const canExportRawMaster = () => hasNativeRaw();

/**
 * Send a RAW file to the desktop app's decoder and get back the full-size developed picture as a JPEG. The original file
 * is not changed. Rejects with a plain message when the camera or compression mode cannot be read.
 */
export async function developRaw(file: Blob, extension = 'nef', options?: { size?: 'full' | 'screen' }): Promise<Blob> {
  // Do not silently reinterpret unknown formats (or path-like values) as a Nikon NEF or any one maker's format.
  // The native decoder independently validates its extension as a second boundary.
  const normalizedExtension = validateRawExtension(extension);
  if (normalizedExtension === 'dng') await assertReadableCompression(file);
  if (!hasNativeRaw()) return developRawInBrowser(file);
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    // 'screen': half the sensor's width and height on desktop (about 4,100 px for a Z 8), about three times faster, for the
    // screen-size copy kept after import. The browser build develops at full size until its WebAssembly is rebuilt.
    const headers: Record<string, string> = { 'x-file-extension': normalizedExtension };
    if (options?.size === 'screen') headers['x-develop-size'] = 'screen';
    const result = await invoke<ArrayBuffer>('develop_raw', bytes, { headers });
    return new Blob([result], { type: 'image/jpeg' });
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'This RAW file could not be developed.');
  }
}

/**
 * Decode the sensor-derived RGB16 working raster, rather than the JPEG used by
 * the legacy review/editor route. The same InFlight Rust decoder runs through
 * Tauri on desktop and WASM on web; platform codec support is NOT guaranteed.
 * The returned buffer is display-encoded RGB16, not a verified linear camera
 * master. Consumers must separately verify original hash and colour evidence
 * before promoting it to an archival master.
 * Caller owns this scratch buffer; original RAW bytes are never modified.
 */
export async function developRawRgb16(file: Blob): Promise<ArrayBuffer> {
  const { parseRgb16 } = await import('../core/master16');
  await assertReadableCompression(file);
  let picture: ArrayBuffer;
  if (!hasNativeRaw()) {
    const { developRaw16InBrowser } = await import('./rawWasm');
    picture = await developRaw16InBrowser(file);
  } else {
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      picture = await invoke<ArrayBuffer>('develop_raw_rgb16', new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      throw new Error(typeof error === 'string' ? error : 'This RAW file could not be developed.');
    }
  }
  parseRgb16(picture, true); // Validate the decoder's fresh buffer in place when possible.
  return picture;
}

/**
 * The app's native 16-bit develop (`develop_raw_rgb16`): desktop, phone and tablet apps (desktopShell.ts
 * `hasNativeDevelop16`). For V3's develop service, which falls back to WebAssembly when this rejects (an older phone build
 * without the command, or a file the native decoder refuses). The same picture as `developRaw16InBrowser`, byte for byte.
 */
export async function developRawRgb16Native(file: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  const { parseRgb16 } = await import('../core/master16');
  const picture = await invokeNativeDevelop('develop_raw_rgb16', file, { signal });
  parseRgb16(picture, true);
  return picture;
}

/**
 * `developRawRgb16` for a linked desktop original the app reads itself (`develop_raw_rgb16_at`): the RAW never crosses
 * the bridge on its way in. `ranges` gives the compression check its few header bytes without reading the whole file.
 * The caller checks the file's time on disk before and after (v3LinkedFiles.ts); the command refuses another size.
 */
export async function developRawRgb16At(path: string, size: number, ranges: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  const { parseRgb16 } = await import('../core/master16');
  signal?.throwIfAborted();
  await assertReadableCompression(ranges);
  const { invoke } = await import('@tauri-apps/api/core');
  signal?.throwIfAborted();
  let picture: ArrayBuffer;
  try {
    const [ticket, length] = await invoke<[number, number]>('develop_raw_rgb16_at', { path, size });
    picture = await readHeldPicture(ticket, length, (offset, piece) => invoke<ArrayBuffer>('developed_take', { ticket, offset, length: piece }),
      () => invoke('developed_drop', { ticket }), signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(typeof error === 'string' ? error : error instanceof Error ? error.message : 'This RAW file could not be developed.');
  }
  parseRgb16(picture, true);
  return picture;
}

/** Bytes per `developed_take`: one 272 MB response took the Linux bridge about 10 s (1 Dec 2026). */
export const HELD_PIECE_BYTES = 32 * 1024 * 1024;
/** Pieces read at once. */
const HELD_READERS = 3;

/**
 * A picture the desktop app holds (`develop_raw_rgb16_at`), read in pieces into one buffer: the same bytes in the same
 * order. A short or missing piece fails the read and lets the rest go (`drop`), never a picture with a hole in it.
 */
export async function readHeldPicture(
  ticket: number, length: number,
  take: (offset: number, length: number) => Promise<ArrayBuffer>, drop: () => Promise<unknown>, signal?: AbortSignal,
): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(ticket)) throw new Error('The developed picture is empty.');
  try {
    // A decoder can return a held ticket after the caller has moved on. Do not allocate its full raster.
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(length) || length <= 0) throw new Error('The developed picture is empty.');
    const out = new Uint8Array(length);
    let next = 0;
    let failure: { error: unknown } | undefined;
    const reader = async () => {
      try {
        while (!failure && next < length) {
          signal?.throwIfAborted();
          const at = next;
          const want = Math.min(HELD_PIECE_BYTES, length - at);
          next += want;
          const piece = await take(at, want);
          if (failure) return;
          signal?.throwIfAborted();
          if (piece.byteLength !== want) throw new Error('The developed picture came back incomplete.');
          out.set(new Uint8Array(piece), at);
        }
      } catch (error) {
        failure ??= { error };
      }
    };
    // Each reader captures errors so the group drains all issued IPC reads before we release the ticket or start fallback.
    await Promise.all(Array.from({ length: Math.min(HELD_READERS, Math.ceil(length / HELD_PIECE_BYTES)) }, reader));
    if (failure) throw failure.error;
    signal?.throwIfAborted();
    return out.buffer;
  } catch (error) {
    await drop().catch(() => undefined);
    throw error;
  }
}

/**
 * The apps' half-size 16-bit develop for edits (`develop_raw_rgb16_half`: the same develop as the web build's
 * `developRaw16HalfInBrowser`, a quarter of the full develop's pixels), with the full develop's size. Desktop, phone
 * and tablet apps: sent as raw bytes, or as base64 on Android (`invokeNativeDevelop`).
 */
export async function developRawRgb16Half(file: Blob, signal?: AbortSignal): Promise<{ picture: ArrayBuffer; fullSize: { width: number; height: number } | null }> {
  const { parseRgb16 } = await import('../core/master16');
  signal?.throwIfAborted();
  await assertReadableCompression(file);
  const sized = await invokeNativeDevelop('develop_raw_rgb16_half', file, { signal });
  const { picture, fullSize } = splitSizedRgb16(sized);
  parseRgb16(picture, true);
  return { picture, fullSize };
}

/** The recovery's exposure offset as the native commands take it: thousandths of an EV, -3000 to -1. */
export const recoveryMilli = (ev: number) => Math.max(-3000, Math.min(-1, Math.round(ev * 1000)));

/**
 * The recovery develop (src/core/highlightRecovery.ts) by the apps' native decoder, on every core
 * (`develop_raw_rgb16_recovery`): the same kestrel_raw code and rounding as the WebAssembly `develop16Recovery`, so the
 * same picture. `half`: the editing copy with the full develop's size, as `developRawRgb16Half` gives it; else the
 * full-size picture, as `developRawRgb16Native`. Rejects in plain words (V3's develop service then uses WebAssembly).
 */
export async function developRawRgb16Recovery(file: Blob, ev: number, half: boolean, signal?: AbortSignal): Promise<{ picture: ArrayBuffer; fullSize: { width: number; height: number } | null }> {
  const { parseRgb16 } = await import('../core/master16');
  signal?.throwIfAborted();
  await assertReadableCompression(file);
  const reply = await invokeNativeDevelop('develop_raw_rgb16_recovery', file, { signal, headers: { 'x-kestrel-recovery-ev': String(recoveryMilli(ev)), 'x-kestrel-half': half ? '1' : '0' } });
  const out = half ? splitSizedRgb16(reply) : { picture: reply, fullSize: null };
  parseRgb16(out.picture, true);
  return out;
}

/**
 * The full-size recovery develop of a linked desktop original the app reads itself (`develop_raw_rgb16_recovery_at`),
 * read back in pieces like `developRawRgb16At`: the RAW never crosses the bridge, and the picture comes back in pieces.
 */
export async function developRawRgb16RecoveryAt(path: string, size: number, ranges: Blob, ev: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  const { parseRgb16 } = await import('../core/master16');
  signal?.throwIfAborted();
  await assertReadableCompression(ranges);
  const { invoke } = await import('@tauri-apps/api/core');
  signal?.throwIfAborted();
  let picture: ArrayBuffer;
  try {
    const [ticket, length] = await invoke<[number, number]>('develop_raw_rgb16_recovery_at', { path, size, evMilli: recoveryMilli(ev) });
    picture = await readHeldPicture(ticket, length, (offset, piece) => invoke<ArrayBuffer>('developed_take', { ticket, offset, length: piece }),
      () => invoke('developed_drop', { ticket }), signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(typeof error === 'string' ? error : error instanceof Error ? error.message : 'This RAW file could not be developed.');
  }
  parseRgb16(picture, true);
  return picture;
}

/** `develop_raw_rgb16_half`'s reply: the full develop's width and height (u32 LE each), then the picture. */
export function splitSizedRgb16(sized: ArrayBuffer): { picture: ArrayBuffer; fullSize: { width: number; height: number } | null } {
  if (sized.byteLength < 16) throw new Error('This RAW file could not be developed.');
  const view = new DataView(sized);
  const width = view.getUint32(0, true), height = view.getUint32(4, true);
  return { picture: sized.slice(8), fullSize: width > 0 && height > 0 ? { width, height } : null };
}

/**
 * Experimental: decode a RAW file straight to a 16-bit TIFF, with none of the 8-bit JPEG intermediate `developRaw` uses.
 * No colour profile is embedded yet and Nikon High Efficiency files are not covered (no system-decoder fallback here), so
 * this is offered as an extra, clearly-labelled download next to the normal editor path, not a replacement for it.
 */
export async function developRawPrecision(file: Blob): Promise<Blob> {
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const result = await invoke<ArrayBuffer>('develop_raw_precision', bytes);
    proveTiff16(result); // Structural proof only; sensor/colour/rights require separate evidence.
    return new Blob([result], { type: 'image/tiff' });
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'A 16-bit TIFF could not be produced for this RAW file.');
  }
}

/**
 * Native 16-bit TIFF POC, edited from the original sensor RAW bytes rather than
 * the 8-bit JPEG preview. Preflight unsupported adjustments before invoking.
 * No validated ICC profile or HE/HE* guarantee yet; do not call it production.
 */
export async function developRawPrecisionEdited(file: Blob, recipe: NativeRawMasterRecipe, framing: NativeRawMasterFraming): Promise<Blob> {
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const result = await invoke<ArrayBuffer>('develop_raw_precision_edited', bytes, {
      headers: { 'x-kestrel-master-edit': JSON.stringify(recipe), 'x-kestrel-master-framing': JSON.stringify(framing) },
    });
    proveTiff16(result); // Never offer a malformed or 8-bit output as a precision TIFF.
    return new Blob([result], { type: 'image/tiff' });
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'Could not produce the edited 16-bit RAW master.');
  }
}

/** How a RAW's sensor data is stored, as far as decoding is concerned. */
export type RawSensorMode = 'nikon-he' | 'nikon-he-star' | 'other';

/** Enough of the file's start for its headers; the rest of a 60 MB RAW is never read for this. */
const SENSOR_MODE_PREFIX = 4 * 1024 * 1024;
/** Never read more than this for the check; the headers of every body tested sit within 8 MiB. */
const SENSOR_MODE_LIMIT = 64 * 1024 * 1024;

/** Ask with 4 MiB, then twice as much each time the headers run further, up to the limit or the whole file. */
async function stepwise(file: Blob, ask: (prefixBytes: number) => Promise<string>): Promise<RawSensorMode> {
  for (let bytes = SENSOR_MODE_PREFIX; ; bytes *= 2) {
    const mode = await ask(Math.min(bytes, file.size));
    if (mode === 'nikon-he' || mode === 'nikon-he-star') return mode;
    if (mode !== 'need-more' || bytes >= file.size || bytes >= SENSOR_MODE_LIMIT) return 'other';
  }
}

/**
 * Whether a NEF is Nikon High Efficiency (HE or HE*), read from the file's headers only (natively on desktop, by the
 * WebAssembly pipeline in the browser). Anything else, or anything unreadable, is 'other': it only ever adds a label.
 */
export async function rawSensorMode(file: Blob, filename: string): Promise<RawSensorMode> {
  if (!/\.nef$/i.test(filename)) return 'other';
  if (!hasNativeRaw()) return webRawAvailable() ? stepwise(file, (bytes) => sensorModeInBrowser(file, bytes)) : 'other';
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await stepwise(file, async (bytes) => invoke<string>('raw_sensor_mode', new Uint8Array(await file.slice(0, bytes).arrayBuffer()),
      { headers: { 'x-file-length': String(file.size) } }));
  } catch {
    return 'other';
  }
}

/**
 * Strict preflight for experimental Nikon precision output. Unlike rawSensorMode,
 * an incomplete/unavailable header inspection is never interpreted as a verified
 * non-HE NEF. A positive 'other' answer only means the decoder inspected enough
 * header bytes to classify the compression; it is not a licence grant.
 */
export async function verifiedNikonSensorMode(
  file: Blob,
  ask: (prefix: number) => Promise<string>,
): Promise<RawSensorMode | 'unknown'> {
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return 'unknown';
  for (let bytes = SENSOR_MODE_PREFIX; ; bytes *= 2) {
    const length = Math.min(bytes, file.size);
    let mode: string;
    try {
      mode = await ask(length);
    } catch {
      return 'unknown';
    }
    if (mode === 'nikon-he' || mode === 'nikon-he-star' || mode === 'other') return mode;
    if (mode !== 'need-more' || length === file.size || length >= SENSOR_MODE_LIMIT) return 'unknown';
  }
}

/** The 16-bit path was refused for this file: its compression could not be classified. */
export class RawPrecisionUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = 'RawPrecisionUnavailableError'; }
}

/**
 * Fail closed if a RAW's compression header cannot be positively classified, and say which it is. Nikon HE/HE* go
 * through the same 16-bit paths as every other RAW: the owner's ticoraw decision (19 Nov 2026) covers 16-bit output
 * too (owner, 25 Nov 2026; NOTICE.md). The returned mode is for honest labelling, not a licence certificate.
 */
export async function requireVerifiedNikonPrecisionMode(file: Blob): Promise<RawSensorMode> {
  if (!hasNativeRaw() && !webRawAvailable()) {
    throw new RawPrecisionUnavailableError('Nikon RAW compression could not be verified; no precision export was made.');
  }
  const ask = !hasNativeRaw()
    ? (bytes: number) => inspectSensorModeInBrowser(file, bytes)
    : async (bytes: number) => {
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke<string>('raw_sensor_mode', new Uint8Array(await file.slice(0, bytes).arrayBuffer()),
        { headers: { 'x-file-length': String(file.size) } });
    };
  return precisionSensorMode(await verifiedNikonSensorMode(file, ask));
}

/** The gate's decision: every classified compression (HE and HE* included) passes; an unclassified one fails closed. */
export function precisionSensorMode(mode: RawSensorMode | 'unknown'): RawSensorMode {
  if (mode === 'unknown') throw new RawPrecisionUnavailableError('Nikon RAW compression could not be verified; no precision export was made.');
  return mode;
}

/** Plain words for how a developed picture was made from the sensor data. */
export function sensorModeLabel(mode: RawSensorMode): string | null {
  if (mode === 'nikon-he') return 'Nikon High Efficiency';
  if (mode === 'nikon-he-star') return 'Nikon High Efficiency*';
  return null;
}

/**
 * A lossless DNG of a Nikon High Efficiency NEF's sensor data, made by the desktop app's own decoder. The original is
 * only read. Rejects in plain words for files that need no copy (other NEF modes and makers already open everywhere).
 */
export async function rawDngCopy(file: Blob): Promise<Blob> {
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const result = await invoke<ArrayBuffer>('raw_dng_copy', bytes);
    return new Blob([result], { type: 'image/x-adobe-dng' });
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'A DNG copy could not be made from this RAW file.');
  }
}

export async function thumbOf(bitmap: ImageBitmap): Promise<Float32Array> {
  const canvas = document.createElement('canvas');
  canvas.width = THUMB; canvas.height = THUMB;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0, THUMB, THUMB);
  const { data } = context.getImageData(0, 0, THUMB, THUMB);
  const out = new Float32Array(THUMB * THUMB);
  for (let i = 0; i < out.length; i += 1) out[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  return out;
}

/**
 * How far (clockwise) a developed picture must turn to match the camera's own preview, without making the turned copy:
 * the desktop preview cache turns its stored files itself (preview_cache_rotate). 0 when they match, there is no
 * preview, or either picture cannot be opened.
 */
export async function previewTurn(developed: Blob, preview: Blob | null): Promise<0 | 90 | 180 | 270> {
  if (!preview) return 0;
  let picture: ImageBitmap | undefined;
  let guide: ImageBitmap | undefined;
  try {
    picture = await createImageBitmap(developed);
    guide = await createImageBitmap(preview);
    return bestTurn(
      { thumb: await thumbOf(guide), portrait: guide.height > guide.width },
      { thumb: await thumbOf(picture), portrait: picture.height > picture.width },
    );
  } catch {
    return 0;
  } finally {
    picture?.close();
    guide?.close();
  }
}

/**
 * Turn a developed picture to match the camera's own preview. The sensor data is stored sideways-on and some cameras'
 * rotation flags say "normal" for an upright-portrait photo, so the preview, which the camera rotated, is the guide.
 * Returns the picture untouched when it already matches or there is no preview to compare with.
 */
export async function matchPreviewOrientation(developed: Blob, preview: Blob | null): Promise<Blob> {
  // Validate the decoder output before the editor replaces its current source.
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(developed);
  } catch {
    throw new Error('The developed RAW picture could not be opened.');
  }

  let guide: ImageBitmap | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    if (!preview) return developed;
    guide = await createImageBitmap(preview);
    const turn = bestTurn(
      { thumb: await thumbOf(guide), portrait: guide.height > guide.width },
      { thumb: await thumbOf(picture), portrait: picture.height > picture.width },
    );
    if (turn === 0) return developed;
    canvas = document.createElement('canvas');
    const sideways = turn === 90 || turn === 270;
    canvas.width = sideways ? picture.height : picture.width;
    canvas.height = sideways ? picture.width : picture.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not create the orientation canvas.');
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((turn * Math.PI) / 180);
    context.drawImage(picture, -picture.width / 2, -picture.height / 2);
    const target = canvas;
    const rotated = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, 'image/jpeg', 0.95));
    if (!rotated || rotated.type !== 'image/jpeg' || rotated.size === 0) throw new Error('Could not encode the oriented picture.');
    return rotated;
  } catch (error) {
    // Orientation matching is optional once the full-size picture is readable.
    console.warn('RAW orientation matching failed; keeping the decoded orientation.', error);
    return developed;
  } finally {
    guide?.close();
    picture.close();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
