/**
 * How the service turns a RAW file into its full-size 16-bit picture. Two ways, the same bytes out:
 *
 * - `native`: `inflight-develop16` (crates/kestrel-raw/src/bin), InFlight's own RAW pipeline built for this machine. It
 *   uses every core (rayon, multi-threaded Nikon HE). Measured on a 24 MP synthetic DNG: 4.0 s against 24.7 s for one
 *   WebAssembly thread, with every 16-bit sample identical (services/processing/README.md, "Speed").
 * - `wasm`: `kestrel_raw.wasm`, exactly what the web app runs; used when the native program is not there.
 *
 * The original reaches the native program on stdin and the picture comes back on stdout: no file is written.
 */
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseRgb16, type Rgb16Image } from '../../../src/core/master16';
import { instantiateRawWasm, type RawWasm } from '../../../src/providers/wasiShim';

/** A refusal the person can understand; `status` is the HTTP status to answer with. */
export class ProcessingRefusal extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 422) { super(message); }
}

export interface Developer {
  readonly kind: 'native' | 'wasm';
  /**
   * The full-size develop; with `recoveryEv` below 0, the recovery develop (src/core/highlightRecovery.ts), the same
   * picture the device develops for that recipe.
   */
  develop16(file: Uint8Array, recoveryEv?: number): Promise<Rgb16Image>;
  /**
   * InFlight's JPEG of a 16-bit picture at quality 1..100 (crates/kestrel-raw/src/jpeg_encode.rs: natively
   * `inflight-jpeg`, else the WebAssembly). Null when neither is there; then render.ts uses src/core/jpegEncode.ts,
   * which gives the very same bytes, more slowly.
   */
  encodeJpeg?(picture: Rgb16Image, quality: number): Promise<Uint8Array | null>;
}

/** The half-size develop's answer, exactly as the web app's WebAssembly gives it (`parseRgb16` layout). */
export interface HalfPicture { picture: Uint8Array; fullSize: { width: number; height: number } | null }

/** Above this, the decoder instance is dropped after a develop so its memory is given back (as in the web worker). */
const RECYCLE_ABOVE_BYTES = 256 * 1024 * 1024;

/** The RAW decoder as WebAssembly, compiled once, with a fresh instance after a big frame or a trap. */
export class WasmDeveloper implements Developer {
  readonly kind = 'wasm' as const;
  private instance: RawWasm | null = null;
  constructor(private readonly module: WebAssembly.Module) {}

  async develop16(file: Uint8Array, recoveryEv?: number): Promise<Rgb16Image> {
    const raw = this.instance ??= await instantiateRawWasm(this.module);
    let bytes: Uint8Array;
    try {
      if (recoveryEv !== undefined && recoveryEv < 0) {
        const recovered = raw.develop16Recovery(file, recoveryEv, false);
        if (!recovered) throw new Error('This RAW file could not be developed with its highlights brought back.');
        bytes = recovered.picture;
      } else {
        bytes = raw.develop16(file);
      }
    } catch (error) {
      this.instance = null; // never reuse a module that may be in a broken state
      const said = error instanceof Error && /^This (RAW file|device)/.test(error.message) ? error.message.replace('This device ran out of room', 'The service ran out of room').replace(' InFlight keeps using the preview stored in the file.', '') : 'This RAW file could not be read.';
      throw new ProcessingRefusal('RAW_UNREADABLE', said);
    }
    if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) this.instance = null;
    return parseRgb16(bytes.buffer as ArrayBuffer, true);
  }

  async encodeJpeg(picture: Rgb16Image, quality: number): Promise<Uint8Array | null> {
    const raw = this.instance ??= await instantiateRawWasm(this.module);
    try {
      const jpeg = raw.encodeJpegRgb16(picture, quality);
      if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) this.instance = null;
      return jpeg;
    } catch {
      this.instance = null;
      return null; // the JS encoder gives the same bytes
    }
  }

  /**
   * The half-size develop for edit previews: the very function the web app's RAW worker calls, so the bytes are the
   * device's own (services/processing/test/stages.test.ts compares them).
   */
  async develop16Half(file: Uint8Array): Promise<HalfPicture> {
    const raw = this.instance ??= await instantiateRawWasm(this.module);
    let half: { picture: Uint8Array; fullSize: { width: number; height: number } | null };
    try { half = raw.develop16Half(file); } catch {
      this.instance = null;
      throw new ProcessingRefusal('RAW_UNREADABLE', 'This RAW file could not be read.');
    }
    const picture = half.picture.slice(); // out of the module's memory before the next call reuses it
    if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) this.instance = null;
    return { picture, fullSize: half.fullSize };
  }
}

function executable(path: string) { try { accessSync(path, constants.X_OK); return true; } catch { return false; } }

/** Kept for older callers and tests: the WebAssembly developer. */
export { WasmDeveloper as RawDecoder };

/** The native develop program; `threads` bounds its rayon pool so concurrent jobs share the CPUs instead of fighting. */
export class NativeDeveloper implements Developer {
  readonly kind = 'native' as const;
  /** `inflight-jpeg` beside the develop program, when it is there. */
  private readonly jpegProgram: string | null;
  constructor(private readonly program: string, private readonly threads?: number) {
    const sibling = join(dirname(program), 'inflight-jpeg');
    this.jpegProgram = sibling !== program && executable(sibling) ? sibling : null;
  }

  private env(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '' };
    if (this.threads && this.threads > 0) env.RAYON_NUM_THREADS = String(this.threads);
    return env;
  }

  /** The native encoder over stdin/stdout (the picture in `rgb16_bytes` layout); null when it is missing or fails. */
  encodeJpeg(picture: Rgb16Image, quality: number): Promise<Uint8Array | null> {
    const program = this.jpegProgram;
    if (!program) return Promise.resolve(null);
    return new Promise((resolve) => {
      const child = spawn(program, [String(Math.min(100, Math.max(1, Math.round(quality))))], { stdio: ['pipe', 'pipe', 'ignore'], env: this.env() });
      const parts: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => parts.push(chunk));
      child.on('error', () => resolve(null));
      child.on('close', (code) => resolve(code === 0 ? new Uint8Array(Buffer.concat(parts)) : null));
      child.stdin.on('error', () => undefined);
      const head = Buffer.alloc(8);
      head.writeUInt32LE(picture.width, 0);
      head.writeUInt32LE(picture.height, 4);
      child.stdin.write(head);
      child.stdin.end(Buffer.from(picture.data.buffer, picture.data.byteOffset, picture.data.byteLength));
    });
  }

  develop16(file: Uint8Array, recoveryEv?: number): Promise<Rgb16Image> {
    // Thousandths of an EV, as the WebAssembly develop rounds it, so both give the same picture.
    const args = recoveryEv !== undefined && recoveryEv < 0 ? ['--recovery-ev', String(Math.max(-3000, Math.round(recoveryEv * 1000)) / 1000)] : [];
    return new Promise((resolve, reject) => {
      const child = spawn(this.program, args, { stdio: ['pipe', 'pipe', 'pipe'], env: this.env() });
      const parts: Buffer[] = [];
      let total = 0;
      let said = '';
      child.stdout.on('data', (chunk: Buffer) => { parts.push(chunk); total += chunk.byteLength; });
      child.stderr.on('data', (chunk: Buffer) => { if (said.length < 400) said += chunk.toString('utf8'); });
      child.on('error', () => reject(new ProcessingRefusal('FAILED', 'The service could not start its RAW develop.', 500)));
      child.on('close', (code) => {
        if (code !== 0) {
          const line = said.trim().split('\n')[0] ?? '';
          reject(new ProcessingRefusal('RAW_UNREADABLE', /^This (RAW file|device)/.test(line) ? line.slice(0, 200) : 'This RAW file could not be read.'));
          return;
        }
        const out = Buffer.concat(parts, total);
        try { resolve(parseRgb16(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer, true)); }
        catch { reject(new ProcessingRefusal('RAW_UNREADABLE', 'This RAW file could not be read.')); }
      });
      child.stdin.on('error', () => undefined); // a refusal closes stdin early; the exit code says why
      child.stdin.end(Buffer.from(file.buffer, file.byteOffset, file.byteLength));
    });
  }
}
