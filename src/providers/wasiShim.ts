/**
 * The few WASI functions InFlight's RAW WebAssembly (crates/kestrel-raw-wasm, built for wasm32-wasip1) imports: random
 * bytes, the clock, an empty environment, and stderr. Nothing touches files or the network. A decoder panic writes its
 * message to stderr before stopping, so the message is kept and can be shown in plain words.
 */

export interface WasiShim {
  imports: { wasi_snapshot_preview1: Record<string, (...args: never[]) => number> };
  /** Hand the shim the module's memory once it is instantiated. */
  attach(memory: WebAssembly.Memory): void;
  /** What the module last wrote to stderr (a panic message), or ''. */
  stderr(): string;
}

const SUCCESS = 0;
const BAD_FILE = 8; // WASI errno EBADF

export class WasiExit extends Error {
  constructor(readonly code: number) { super(`The RAW decoder stopped (exit ${code}).`); }
}

export function createWasiShim(): WasiShim {
  let memory: WebAssembly.Memory | null = null;
  let errorText = '';
  const view = () => {
    if (!memory) throw new Error('WASI memory not attached');
    return new DataView(memory.buffer);
  };
  const bytes = (pointer: number, length: number) => new Uint8Array(memory!.buffer, pointer, length);
  const functions = {
    random_get(pointer: number, length: number) {
      // getRandomValues fills at most 65,536 bytes per call.
      for (let offset = 0; offset < length; offset += 65536) {
        crypto.getRandomValues(bytes(pointer + offset, Math.min(65536, length - offset)));
      }
      return SUCCESS;
    },
    environ_sizes_get(countPointer: number, sizePointer: number) {
      view().setUint32(countPointer, 0, true);
      view().setUint32(sizePointer, 0, true);
      return SUCCESS;
    },
    environ_get() {
      return SUCCESS;
    },
    clock_time_get(clock: number, _precision: bigint, timePointer: number) {
      // 0 is wall-clock time; everything else is treated as the monotonic clock. Nanoseconds.
      const nanoseconds = clock === 0 ? BigInt(Date.now()) * 1_000_000n : BigInt(Math.round(performance.now() * 1_000_000));
      view().setBigUint64(timePointer, nanoseconds, true);
      return SUCCESS;
    },
    fd_write(fd: number, iovs: number, iovsLength: number, writtenPointer: number) {
      let written = 0;
      for (let i = 0; i < iovsLength; i += 1) {
        const pointer = view().getUint32(iovs + i * 8, true);
        const length = view().getUint32(iovs + i * 8 + 4, true);
        if (fd === 2) errorText = (errorText + new TextDecoder().decode(bytes(pointer, length))).slice(-2000);
        written += length;
      }
      view().setUint32(writtenPointer, written, true);
      return fd === 1 || fd === 2 ? SUCCESS : BAD_FILE;
    },
    proc_exit(code: number): number {
      throw new WasiExit(code);
    },
    sched_yield() {
      return SUCCESS;
    },
  };
  return {
    imports: { wasi_snapshot_preview1: functions as unknown as Record<string, (...args: never[]) => number> },
    attach(attached) { memory = attached; },
    stderr: () => errorText,
  };
}

/** The C interface of crates/kestrel-raw-wasm. */
interface RawExports {
  memory: WebAssembly.Memory;
  kr_alloc(length: number): number;
  kr_free(pointer: number, length: number): void;
  kr_develop(pointer: number, length: number): number;
  kr_develop16(pointer: number, length: number): number;
  /** Binaries built before the half-size develop don't have it. */
  kr_develop16_half?(pointer: number, length: number): number;
  /** The full develop's size for the last half develop (0 when unknown); binaries before it don't have them. */
  kr_full_width?(): number;
  kr_full_height?(): number;
  kr_sensor_mode(pointer: number, length: number, fileLength: number): number;
  /** The recovery develop and its exposure offset; binaries built before them don't have them. */
  kr_develop16_recovery?(pointer: number, length: number, evMilli: number, half: number): number;
  kr_take_look?(): number;
  kr_develop16_recovery_from?(pointer: number, length: number, evMilli: number, picture: number, pictureLength: number, look: number, lookLength: number): number;
  kr_recovery_offset?(pointer: number, length: number): number;
  /** InFlight's JPEG encoder (kestrel_raw::jpeg_encode); binaries built before it don't have it. */
  kr_encode_jpeg16?(pointer: number, length: number, quality: number): number;
  kr_result_pointer(): number;
  kr_result_len(): number;
  /** The half develop with the frame settings the detail view's region develop needs; binaries before it don't have these. */
  kr_develop16_half_settled?(pointer: number, length: number): number;
  kr_settings_pointer?(): number;
  kr_settings_len?(): number;
  kr_region_open?(pointer: number, length: number, settings: number, settingsLength: number): number;
  kr_region?(x: number, y: number, width: number, height: number): number;
  kr_region_x?(): number;
  kr_region_y?(): number;
  kr_region_close?(): void;
  kr_region_width?(): number;
  kr_region_height?(): number;
  /** The camera's as-shot white read from the metadata (kelvin, Duv as two f32); binaries before it don't have it. */
  kr_as_shot_white?(pointer: number, length: number): number;
}

export type WasmSensorMode = 'nikon-he' | 'nikon-he-star' | 'other' | 'need-more';

/** A half-size develop and the size the full develop of the same file has (turned as the camera was held). */
export interface HalfDevelop {
  /** The 16-bit picture, in `develop16`'s layout exactly (`parseRgb16` reads it unchanged). */
  picture: Uint8Array;
  /** The full develop's width and height; null only from a binary too old to say. */
  fullSize: { width: number; height: number } | null;
  /**
   * What the develop settled for the whole frame (its look), for the detail view's region develop (`regionOpen`); null
   * for sensors the region develop doesn't cover, and from binaries before it.
   */
  settings: Uint8Array | null;
}

/** One region of the full-size develop: the picture (`develop16`'s layout) and where its top-left sits on the full picture. */
export interface RegionPicture {
  picture: Uint8Array;
  x: number;
  y: number;
}

/** Width and height from the head of a 16-bit picture (u32 each, little-endian). */
function pictureSize(picture: Uint8Array): { width: number; height: number } | null {
  if (picture.byteLength < 8) return null;
  const view = new DataView(picture.buffer, picture.byteOffset, 8);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** One instance of InFlight's RAW WebAssembly. After any failure that stopped the module, make a new one. */
export interface RawWasm {
  develop(file: Uint8Array): Uint8Array;
  /** The full-size 16-bit picture: width and height (u32), then RGB samples (u16), all little-endian. */
  develop16(file: Uint8Array): Uint8Array;
  /**
   * The same picture at half the sensor's width and height (each 2 × 2 sensor block one pixel, then the same develop),
   * several times faster: for editing copies. Same layout; read the size from it, because sensors the half-size
   * develop doesn't cover (and binaries built before it) give the full size. Also says the full develop's size.
   */
  develop16Half(file: Uint8Array): HalfDevelop;
  /** This binary develops regions for the detail view (`regionOpen`, `region`). */
  canRegion(): boolean;
  /**
   * Open a photo for the detail view: decode it once, with the settings from `develop16Half`. Returns the settings to
   * keep (with the frame's noise, read now). Rejects in plain words where the region develop doesn't apply.
   */
  regionOpen(file: Uint8Array, settings: Uint8Array): Uint8Array;
  /** The region (x, y, width, height) of the open photo's upright full-size develop, clipped to the picture. */
  region(x: number, y: number, width: number, height: number): RegionPicture;
  /** The open photo's upright full-size width and height (0 x 0 when none is open). */
  regionSize(): { width: number; height: number };
  /** Let the open photo go. */
  regionClose(): void;
  sensorMode(prefix: Uint8Array, fileLength: number): WasmSensorMode;
  /**
   * How far a recovery develop would lower this RAW's exposure, in EV (0 to -3, in 1/8 EV steps; 0 = nothing recorded
   * above white). Null from a binary built before it, or for a file it could not read.
   */
  recoveryOffset(file: Uint8Array): number | null;
  /**
   * The recovery develop (crates/kestrel-raw/src/highlight_fill.rs): the default develop with the band it rounds to
   * pure white refilled from a develop `ev` darker. Same layout and size facts as `develop16` / `develop16Half`. Null
   * from a binary built before it.
   */
  develop16Recovery(file: Uint8Array, ev: number, half: boolean): HalfDevelop | null;
  /**
   * The half-size recovery from a kept default half develop (`picture`, `develop16Half`'s layout) and its `settings`: one
   * develop instead of two, the same picture as `develop16Recovery(file, ev, true)` bit for bit. Null from a binary
   * before it.
   */
  develop16RecoveryFrom(file: Uint8Array, ev: number, picture: Uint8Array, settings: Uint8Array): HalfDevelop | null;
  /**
   * InFlight's JPEG of a 16-bit picture (`develop16`'s layout) at quality 1..100: the same bytes as
   * src/core/jpegEncode.ts and the native `inflight-jpeg`. Null from a binary built before the encoder.
   */
  encodeJpeg16(picture: Uint8Array, quality: number): Uint8Array | null;
  /** The same from a picture already in memory (one copy into the module, no layout copy first). */
  encodeJpegRgb16(picture: { width: number; height: number; data: Uint16Array }, quality: number): Uint8Array | null;
  /**
   * The camera's as-shot white balance of a RAW (crates/kestrel-raw `as_shot_white_of`: an estimate from the file's own
   * white-balance coefficients and colour matrix, read without developing). Null when the file gives none, and from a
   * binary built before it.
   */
  asShotWhite(file: Uint8Array): { kelvin: number; duv: number } | null;
  /** The module's memory now. WebAssembly memory only ever grows, so this is the high-water mark so far. */
  memoryBytes(): number;
}

/**
 * A 30-byte module that only validates where WebAssembly SIMD (simd128) is supported: it splats a constant into a vector
 * and counts its bits (i8x16.popcnt, from the final SIMD proposal). The RAW decoder is built with SIMD
 * (scripts/build-raw-wasm.mjs), so a browser without it (Safari before 16.4) can't compile it at all.
 */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/** Whether this browser runs the RAW decoder: WebAssembly with SIMD. */
export function wasmSimdSupported(): boolean {
  try {
    return typeof WebAssembly !== 'undefined' && WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

/** What a browser without WebAssembly SIMD is told instead of a develop, in plain words. */
export const WASM_SIMD_MESSAGE = 'This browser is too old to develop RAW files here (it needs WebAssembly SIMD: Safari 16.4 or later, or a current Chrome, Edge or Firefox). InFlight keeps using the preview stored in the file.';

/** Instantiate the RAW decoder from its compiled module. Works in a Web Worker and in Node (for tests). */
export async function instantiateRawWasm(module: WebAssembly.Module): Promise<RawWasm> {
  const shim = createWasiShim();
  const instance = await WebAssembly.instantiate(module, shim.imports as unknown as WebAssembly.Imports);
  const raw = instance.exports as unknown as RawExports;
  shim.attach(raw.memory);
  const withInput = <T>(input: Uint8Array, use: (pointer: number) => T): T => {
    const pointer = raw.kr_alloc(input.length);
    try {
      new Uint8Array(raw.memory.buffer, pointer, input.length).set(input);
      return use(pointer);
    } finally {
      raw.kr_free(pointer, input.length);
    }
  };
  const result = () => new Uint8Array(raw.memory.buffer, raw.kr_result_pointer(), raw.kr_result_len()).slice();
  /** The encoder, with the caller writing `length` input bytes at the given address. Null for a binary without it. */
  const encodeInto = (length: number, quality: number, fill: (pointer: number) => void): Uint8Array | null => {
    if (!raw.kr_encode_jpeg16) return null;
    const q = Math.min(100, Math.max(1, Math.round(quality)));
    let status: number;
    try {
      const pointer = raw.kr_alloc(length);
      try {
        fill(pointer);
        status = raw.kr_encode_jpeg16(pointer, length, q);
      } finally {
        raw.kr_free(pointer, length);
      }
    } catch (error) {
      throw new Error(error instanceof RangeError || /memory allocation/.test(shim.stderr()) ? 'This device ran out of room to save this photo.' : 'The photo could not be saved as a JPEG.', { cause: error });
    }
    const output = result();
    if (status !== 0) throw new Error(new TextDecoder().decode(output) || 'The photo could not be saved as a JPEG.');
    return output;
  };
  const run = (file: Uint8Array, call: (pointer: number, length: number) => number) => {
    let status: number;
    try {
      status = withInput(file, (pointer) => call(pointer, file.length));
    } catch (error) {
      // A trap ("unreachable") after a panic or a failed allocation: say which, in plain words.
      const stderr = shim.stderr();
      if (/memory allocation of \d+ bytes failed/.test(stderr) || error instanceof RangeError) {
        throw new Error('This device ran out of room to develop this RAW file. InFlight keeps using the preview stored in the file.', { cause: error });
      }
      const said = stderr.split('\n').find((line) => line.includes('panicked'))?.replace(/^.*panicked at [^:]*:\d+:\d+:\s*/, '');
      throw new Error(said ? `This RAW file could not be read: ${said}` : 'This RAW file could not be read.', { cause: error });
    }
    const output = result();
    if (status !== 0) throw new Error(new TextDecoder().decode(output) || 'This RAW file could not be read.');
    return output;
  };
  return {
    develop: (file) => run(file, (pointer, length) => raw.kr_develop(pointer, length)),
    develop16: (file) => run(file, (pointer, length) => raw.kr_develop16(pointer, length)),
    develop16Half(file) {
      // A binary built before the half develop gives the full one, whose own size is the full size.
      if (!raw.kr_develop16_half) {
        const picture = run(file, (pointer, length) => raw.kr_develop16(pointer, length));
        return { picture, fullSize: pictureSize(picture), settings: null };
      }
      const settled = raw.kr_develop16_half_settled;
      const picture = run(file, (pointer, length) => (settled ? settled(pointer, length) : raw.kr_develop16_half!(pointer, length)));
      const width = raw.kr_full_width?.() ?? 0;
      const height = raw.kr_full_height?.() ?? 0;
      const settingsLength = settled ? raw.kr_settings_len?.() ?? 0 : 0;
      const settings = settingsLength > 0 ? new Uint8Array(raw.memory.buffer, raw.kr_settings_pointer!(), settingsLength).slice() : null;
      return { picture, fullSize: width > 0 && height > 0 ? { width, height } : null, settings };
    },
    develop16RecoveryFrom(file, ev, picture, settings) {
      if (!raw.kr_develop16_recovery_from) return null;
      const milli = Math.max(-3000, Math.min(0, Math.round(ev * 1000)));
      const developed = withInput(picture, (picturePointer) => withInput(settings, (settingsPointer) =>
        run(file, (pointer, length) => raw.kr_develop16_recovery_from!(pointer, length, milli, picturePointer, picture.length, settingsPointer, settings.length))));
      const width = raw.kr_full_width?.() ?? 0;
      const height = raw.kr_full_height?.() ?? 0;
      // No region-develop settings: the detail view's region develop is the default develop, not this one.
      return { picture: developed, fullSize: width > 0 && height > 0 ? { width, height } : pictureSize(developed), settings: null };
    },
    canRegion: () => typeof raw.kr_region_open === 'function' && typeof raw.kr_region === 'function',
    regionOpen(file, settings) {
      if (!raw.kr_region_open) throw new Error('This build develops the whole picture for the detail view.');
      return run(file, (pointer, length) => withInput(settings, (settingsPointer) => raw.kr_region_open!(pointer, length, settingsPointer, settings.length)));
    },
    region(x, y, width, height) {
      if (!raw.kr_region) throw new Error('This build develops the whole picture for the detail view.');
      const status = raw.kr_region(x >>> 0, y >>> 0, width >>> 0, height >>> 0);
      const output = result();
      if (status !== 0) throw new Error(new TextDecoder().decode(output) || 'This part of the photo could not be developed.');
      return { picture: output, x: raw.kr_region_x?.() ?? x, y: raw.kr_region_y?.() ?? y };
    },
    regionSize: () => ({ width: raw.kr_region_width?.() ?? 0, height: raw.kr_region_height?.() ?? 0 }),
    regionClose: () => raw.kr_region_close?.(),
    memoryBytes: () => raw.memory.buffer.byteLength,
    asShotWhite(file) {
      if (!raw.kr_as_shot_white) return null;
      const status = withInput(file, (pointer) => raw.kr_as_shot_white!(pointer, file.length));
      const output = result();
      if (status !== 0 || output.length !== 8) return null;
      const view = new DataView(output.buffer, output.byteOffset, 8);
      const kelvin = view.getFloat32(0, true), duv = view.getFloat32(4, true);
      return Number.isFinite(kelvin) && Number.isFinite(duv) ? { kelvin: Math.round(kelvin), duv: Math.round(duv * 1e4) / 1e4 } : null;
    },
    recoveryOffset(file) {
      if (!raw.kr_recovery_offset) return null;
      const milli = withInput(file, (pointer) => raw.kr_recovery_offset!(pointer, file.length));
      return milli === -2147483648 ? null : milli / 1000;
    },
    develop16Recovery(file, ev, half) {
      if (!raw.kr_develop16_recovery) return null;
      // Thousandths of an EV, the recipe's own precision, so web, desktop and the service develop the same picture.
      const milli = Math.max(-3000, Math.min(0, Math.round(ev * 1000)));
      const picture = run(file, (pointer, length) => raw.kr_develop16_recovery!(pointer, length, milli, half ? 1 : 0));
      const width = raw.kr_full_width?.() ?? 0;
      const height = raw.kr_full_height?.() ?? 0;
      // No region-develop settings: the detail view's region develop is the default develop, not this one.
      return { picture, fullSize: width > 0 && height > 0 ? { width, height } : pictureSize(picture), settings: null };
    },
    encodeJpeg16(picture, quality) {
      return encodeInto(picture.length, quality, (pointer) => new Uint8Array(raw.memory.buffer, pointer, picture.length).set(picture));
    },
    encodeJpegRgb16({ width, height, data }, quality) {
      const length = 8 + data.length * 2;
      return encodeInto(length, quality, (pointer) => {
        const view = new DataView(raw.memory.buffer, pointer, 8);
        view.setUint32(0, width, true);
        view.setUint32(4, height, true);
        // WebAssembly memory is little-endian, as the layout is; every platform InFlight runs on is too.
        if ((pointer + 8) % 2 === 0) new Uint16Array(raw.memory.buffer, pointer + 8, data.length).set(data);
        else new Uint8Array(raw.memory.buffer, pointer + 8, data.length * 2).set(new Uint8Array(data.buffer, data.byteOffset, data.length * 2));
      });
    },
    sensorMode(prefix, fileLength) {
      const code = withInput(prefix, (pointer) => raw.kr_sensor_mode(pointer, prefix.length, Math.max(fileLength, prefix.length)));
      return code === 1 ? 'nikon-he' : code === 2 ? 'nikon-he-star' : code === 3 ? 'need-more' : 'other';
    },
  };
}
