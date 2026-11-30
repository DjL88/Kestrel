/**
 * Where V3 develops a RAW's sensor data to its full-size 16-bit picture (the decoder's rgb16 layout, see `parseRgb16`).
 *
 * - Desktop app: the native decoder, through the provider V2 used (`developRawRgb16` in src/providers/rawDevelop.ts,
 *   the Tauri command `develop_raw_rgb16`): the same kestrel_raw code, on every core, Nikon HE decoded in parallel.
 * - Browser, phone and tablet: the same Rust decoder compiled to WebAssembly, one core, in its own worker.
 *
 * Either way the picture comes back as a fresh ArrayBuffer that the caller hands on (transfers) to a worker: it is never
 * copied here. The original file is only read.
 *
 * Half size: there is no native half-size 16-bit command yet (#2055), so `developHalf` develops at full size natively
 * on desktop for now, and in the browser does what V3 already does (full size). Callers must not label it as half.
 */
import { hasNativeRaw } from '../../providers/desktopShell';
import { developRaw16InBrowser, RawDevelopTimedOut, webRawAvailable, type RawAskOptions } from '../../providers/rawWasm';

export type DevelopRoute = 'native' | 'wasm' | 'none';

export interface DevelopDeps {
  /** The desktop app's native decoder is here. */
  native: () => boolean;
  /** The WebAssembly decoder can run here. */
  web: () => boolean;
  developNative: (file: Blob) => Promise<ArrayBuffer>;
  developWasm: (file: Blob, options: RawAskOptions) => Promise<ArrayBuffer>;
}

export interface DevelopService {
  /** Which decoder a develop uses here. */
  route(): DevelopRoute;
  canDevelop(): boolean;
  /** The full-size 16-bit picture. With `timeoutMs`, a develop running that long rejects with `RawDevelopTimedOut`. */
  developFull(file: Blob, options?: RawAskOptions): Promise<ArrayBuffer>;
  /** For now the full-size picture as well (see the note at the top); its size is what the buffer says. */
  developHalf(file: Blob, options?: RawAskOptions): Promise<ArrayBuffer>;
}

export const defaultDevelopDeps: DevelopDeps = {
  native: hasNativeRaw,
  web: webRawAvailable,
  developNative: async (file) => (await import('../../providers/rawDevelop')).developRawRgb16(file),
  developWasm: developRaw16InBrowser,
};

/**
 * A native develop cannot be stopped once the command has started, so its time limit only stops the wait: the caller
 * then moves on (an export says it timed out) while the native call finishes and its buffer is let go.
 */
function withLimit(work: Promise<ArrayBuffer>, timeoutMs: number | undefined): Promise<ArrayBuffer> {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return work;
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RawDevelopTimedOut()), timeoutMs);
    work.then((buffer) => { clearTimeout(timer); resolve(buffer); }, (error: unknown) => { clearTimeout(timer); reject(error); });
  });
}

export function createDevelopService(deps: DevelopDeps = defaultDevelopDeps): DevelopService {
  const route = (): DevelopRoute => (deps.native() ? 'native' : deps.web() ? 'wasm' : 'none');
  const developFull = async (file: Blob, options: RawAskOptions = {}): Promise<ArrayBuffer> => {
    const via = route();
    if (via === 'native') return withLimit(deps.developNative(file), options.timeoutMs);
    if (via === 'wasm') return deps.developWasm(file, options);
    throw new Error('This build cannot develop RAW files here.');
  };
  return {
    route,
    canDevelop: () => route() !== 'none',
    developFull,
    developHalf: developFull,
  };
}
