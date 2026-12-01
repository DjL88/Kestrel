/**
 * Where V3 develops a RAW's sensor data to its full-size 16-bit picture (the decoder's rgb16 layout, see `parseRgb16`).
 *
 * - Desktop, phone and tablet apps: the native decoder (`develop_raw_rgb16`, src/providers/rawDevelop.ts
 *   `developRawRgb16Native`): the same kestrel_raw code, on every core, Nikon HE decoded in parallel. The phone and tablet
 *   apps carry kestrel-raw since 1 Dec 2026 (src-tauri/Cargo.toml); an older phone build without the command falls back.
 * - Browser: the same Rust decoder compiled to WebAssembly, one core, in its own worker.
 *
 * Either way the picture comes back as a fresh ArrayBuffer that the caller hands on (transfers) to a worker: it is never
 * copied here. The original file is only read.
 *
 * Half size (edit previews): each 2 x 2 sensor block becomes one pixel, and the full develop's size is given (#2055,
 * #2059). In the browser it is the WebAssembly half develop; in the apps the native one (`develop_raw_rgb16_half`), the
 * same picture byte for byte. Exports always develop full size.
 *
 * Fallback (the apps): when the native develop has finished with an error (a camera the native build cannot read, the app's
 * bridge), the same file may be developed once more with the WebAssembly decoder, the same output contract, and
 * `onFallback` is told so the photo can say which decoder made it. Only when both fail does the develop fail. There is one
 * fallback per develop, never a loop back to native. A timeout is different: the native call may still be running,
 * so no new native or WebAssembly develop starts in this service until that call actually settles.
 */
import { hasNativeDevelop16 } from '../../providers/desktopShell';
import { developRaw16HalfInBrowser, developRaw16InBrowser, RawDevelopTimedOut, webRawAvailable, type RawAskOptions } from '../../providers/rawWasm';
import type { HalfDeveloped } from './rawSource';

export type DevelopRoute = 'native' | 'wasm' | 'none';

export interface DevelopDeps {
  /** The desktop app's native decoder is here. */
  native: () => boolean;
  /** The WebAssembly decoder can run here. */
  web: () => boolean;
  developNative: (file: Blob) => Promise<ArrayBuffer>;
  /** The apps' native half-size develop (desktop, phone, tablet) (a quarter of the pixels), with the full develop's size. */
  developNativeHalf: (file: Blob) => Promise<HalfDeveloped>;
  developWasm: (file: Blob, options: RawAskOptions) => Promise<ArrayBuffer>;
  developWasmHalf: (file: Blob, options: RawAskOptions) => Promise<HalfDeveloped>;
}

/** A develop's options: the decoder's own, and who to tell when the native develop failed and WebAssembly was used. */
export interface DevelopOptions extends RawAskOptions {
  /** Called once, before the WebAssembly develop starts, when the native develop failed. */
  onFallback?: (nativeError: unknown) => void;
}

export interface DevelopService {
  /** Which decoder a develop uses here. */
  route(): DevelopRoute;
  canDevelop(): boolean;
  /** The full-size 16-bit picture. With `timeoutMs`, a develop running that long rejects with `RawDevelopTimedOut`. */
  developFull(file: Blob, options?: DevelopOptions): Promise<ArrayBuffer>;
  /**
   * `developFull` where the desktop app reads the original itself (`native`, a linked original's `developFullNative`): the
   * RAW is not sent across the bridge. The fallback reads it (`original`) for WebAssembly, as `developFull` does.
   */
  developFullFrom(native: () => Promise<ArrayBuffer>, original: () => Promise<Blob>, options?: DevelopOptions): Promise<ArrayBuffer>;
  /** The half-size picture and the full develop's size (natively in the apps, WebAssembly in the browser). */
  developHalf(file: Blob, options?: DevelopOptions): Promise<HalfDeveloped>;
}

export const defaultDevelopDeps: DevelopDeps = {
  native: hasNativeDevelop16,
  web: webRawAvailable,
  developNative: async (file) => (await import('../../providers/rawDevelop')).developRawRgb16Native(file),
  developNativeHalf: async (file) => (await import('../../providers/rawDevelop')).developRawRgb16Half(file),
  developWasm: developRaw16InBrowser,
  developWasmHalf: developRaw16HalfInBrowser,
};

export function createDevelopService(deps: DevelopDeps = defaultDevelopDeps): DevelopService {
  // A deadline does not stop Rust/IPC. Keep the real outstanding calls accounted for and fail fast rather than
  // launching another heavy decoder beside a possibly hung one. This is scoped to this engine's develop service.
  const overdue = new Set<Promise<unknown>>();
  const nativeWithLimit = async <T>(start: () => Promise<T>, timeoutMs: number | undefined): Promise<T> => {
    if (overdue.size) throw new RawDevelopTimedOut();
    const work = Promise.resolve().then(start);
    if (timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return work;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settled = () => { overdue.delete(work); };
    void work.then(settled, settled);
    try {
      return await Promise.race([work, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          overdue.add(work);
          reject(new RawDevelopTimedOut());
        }, timeoutMs);
      })]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  const route = (): DevelopRoute => (deps.native() ? 'native' : deps.web() ? 'wasm' : 'none');
  /** The decoder's own options, without ours. */
  const wasmOptions = ({ onFallback: _told, ...rest }: DevelopOptions): RawAskOptions => rest;
  /**
   * The native develop; when it fails and WebAssembly can run here, `fallback` once (the caller is told first). With no
   * WebAssembly decoder the native error stands. The fallback's own failure is the develop's failure: no second try.
   */
  const nativeThen = async <T>(native: () => Promise<T>, options: DevelopOptions, fallback: () => Promise<T>): Promise<T> => {
    try {
      return await native();
    } catch (error) {
      if (error instanceof RawDevelopTimedOut || overdue.size || !deps.web()) throw error;
      options.onFallback?.(error);
      return fallback();
    }
  };
  const developFull = async (file: Blob, options: DevelopOptions = {}): Promise<ArrayBuffer> => {
    const via = route();
    if (via === 'native') {
      return nativeThen(() => nativeWithLimit(() => deps.developNative(file), options.timeoutMs), options, () => deps.developWasm(file, wasmOptions(options)));
    }
    if (via === 'wasm') return deps.developWasm(file, wasmOptions(options));
    throw new Error('This build cannot develop RAW files here.');
  };
  const developFullFrom = async (native: () => Promise<ArrayBuffer>, original: () => Promise<Blob>, options: DevelopOptions = {}): Promise<ArrayBuffer> => {
    if (route() !== 'native') return developFull(await original(), options);
    return nativeThen(() => nativeWithLimit(native, options.timeoutMs), options, async () => deps.developWasm(await original(), wasmOptions(options)));
  };
  const developHalf = async (file: Blob, options: DevelopOptions = {}): Promise<HalfDeveloped> => {
    const via = route();
    if (via === 'wasm') return deps.developWasmHalf(file, wasmOptions(options));
    if (via === 'native') {
      // The native half develop (every core, a quarter of the pixels); its fallback is WebAssembly's half, the same develop.
      return nativeThen(() => nativeWithLimit(() => deps.developNativeHalf(file), options.timeoutMs), options, () => deps.developWasmHalf(file, wasmOptions(options)));
    }
    throw new Error('This build cannot develop RAW files here.');
  };
  return {
    route,
    canDevelop: () => route() !== 'none',
    developFull,
    developFullFrom,
    developHalf,
  };
}

/**
 * Whether the photo pipeline should run its own background half-size develop of RAW picks. Not where edits and exports
 * develop natively (the desktop, phone and tablet apps): there the pipeline's WebAssembly develop would never be used, and it would only
 * take cores and memory from the native develop. The browser keeps it (its edits can use it).
 */
export function pipelineDevelops(route: DevelopRoute): boolean {
  return route === 'wasm';
}
