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
import { parseRgb16, type Rgb16Image } from '../../../src/core/master16';
import { instantiateRawWasm, type RawWasm } from '../../../src/providers/wasiShim';

/** A refusal the person can understand; `status` is the HTTP status to answer with. */
export class ProcessingRefusal extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 422) { super(message); }
}

export interface Developer {
  readonly kind: 'native' | 'wasm';
  develop16(file: Uint8Array): Promise<Rgb16Image>;
}

/** Above this, the decoder instance is dropped after a develop so its memory is given back (as in the web worker). */
const RECYCLE_ABOVE_BYTES = 256 * 1024 * 1024;

/** The RAW decoder as WebAssembly, compiled once, with a fresh instance after a big frame or a trap. */
export class WasmDeveloper implements Developer {
  readonly kind = 'wasm' as const;
  private instance: RawWasm | null = null;
  constructor(private readonly module: WebAssembly.Module) {}

  async develop16(file: Uint8Array): Promise<Rgb16Image> {
    const raw = this.instance ??= await instantiateRawWasm(this.module);
    let bytes: Uint8Array;
    try {
      bytes = raw.develop16(file);
    } catch (error) {
      this.instance = null; // never reuse a module that may be in a broken state
      const said = error instanceof Error && /^This (RAW file|device)/.test(error.message) ? error.message.replace('This device ran out of room', 'The service ran out of room').replace(' InFlight keeps using the preview stored in the file.', '') : 'This RAW file could not be read.';
      throw new ProcessingRefusal('RAW_UNREADABLE', said);
    }
    if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) this.instance = null;
    return parseRgb16(bytes.buffer as ArrayBuffer, true);
  }
}

/** Kept for older callers and tests: the WebAssembly developer. */
export { WasmDeveloper as RawDecoder };

/** The native develop program; `threads` bounds its rayon pool so concurrent jobs share the CPUs instead of fighting. */
export class NativeDeveloper implements Developer {
  readonly kind = 'native' as const;
  constructor(private readonly program: string, private readonly threads?: number) {}

  develop16(file: Uint8Array): Promise<Rgb16Image> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '' };
      if (this.threads && this.threads > 0) env.RAYON_NUM_THREADS = String(this.threads);
      const child = spawn(this.program, [], { stdio: ['pipe', 'pipe', 'pipe'], env });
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
