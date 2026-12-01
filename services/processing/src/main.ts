/**
 * Starts the processing service from environment variables (never from code):
 *   PORT                               default 8787 (Cloud Run sets 8080)
 *   HOST                               default 127.0.0.1 (this computer only)
 *   INFLIGHT_PROCESSING_TOKEN          bearer token every POST must carry; required when HOST is not this computer
 *   INFLIGHT_PROCESSING_MAX_MB         largest original accepted, default 200
 *   INFLIGHT_PROCESSING_DIRECT_MB      largest original taken in one POST, default all of MAX_MB; set 32 on Cloud Run
 *   INFLIGHT_PROCESSING_ORIGINS        comma-separated web origins allowed to call from a browser
 *   INFLIGHT_PROCESSING_PUBLIC_URL     the address the app uses for this service (for signed upload addresses)
 *   INFLIGHT_PROCESSING_WORKERS        photos at once; default min(CPUs, memory / INFLIGHT_PROCESSING_JOB_MB)
 *   INFLIGHT_PROCESSING_JOB_MB         memory one job may need at its peak, default 1500
 *   INFLIGHT_DEVELOP16                 path to the native inflight-develop16 program; default: next to this service in
 *                                      the image, else crates/kestrel-raw/target/release; "wasm" forces the WebAssembly
 *   INFLIGHT_DEVELOP_THREADS           threads for one native develop, default every CPU
 *   INFLIGHT_RAW_WASM                  path to kestrel_raw.wasm, default src/assets/wasm/kestrel_raw.wasm in the repository
 * Logs only that it started, where and how; never anything about a request.
 */
import { accessSync, constants, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createProcessingServer, type Processor } from './server';
import { ProcessingPool, poolSize } from './pool';

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);

function executable(path: string) { try { accessSync(path, constants.X_OK); return true; } catch { return false; } }

function nativeProgram(): string | null {
  const chosen = process.env.INFLIGHT_DEVELOP16?.trim();
  if (chosen === 'wasm') return null;
  const candidates = chosen ? [chosen] : [
    '/usr/local/bin/inflight-develop16',
    fileURLToPath(new URL('../../../crates/kestrel-raw/target/release/inflight-develop16', import.meta.url)),
  ];
  return candidates.find(executable) ?? null;
}

async function main() {
  const host = process.env.HOST?.trim() || '127.0.0.1';
  const port = Number(process.env.PORT ?? 8787);
  const token = process.env.INFLIGHT_PROCESSING_TOKEN?.trim() || null;
  if (!LOCAL.has(host) && !token) {
    console.error('Refusing to listen beyond this computer without INFLIGHT_PROCESSING_TOKEN.');
    process.exit(2);
  }
  const mb = (name: string, fallback: number) => { const n = Number(process.env[name] ?? fallback); return Number.isFinite(n) && n > 0 ? n : fallback; };
  const maxInputBytes = Math.round(mb('INFLIGHT_PROCESSING_MAX_MB', 200) * 1_000_000);
  const directMaxBytes = process.env.INFLIGHT_PROCESSING_DIRECT_MB ? Math.round(mb('INFLIGHT_PROCESSING_DIRECT_MB', 32) * 1_048_576) - 64 * 1024 : maxInputBytes;
  const wasmPath = process.env.INFLIGHT_RAW_WASM || fileURLToPath(new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url));
  const native = nativeProgram();
  let wasmReady = false;
  try { new WebAssembly.Module(readFileSync(wasmPath)); wasmReady = true; } catch { wasmReady = false; }
  if (!native && !wasmReady) {
    console.error('No RAW develop found: build crates/kestrel-raw (cargo build --release --bin inflight-develop16) or the WebAssembly (npm run raw:wasm).');
    process.exit(2);
  }
  const workers = process.env.INFLIGHT_PROCESSING_WORKERS
    ? Math.max(1, Math.floor(mb('INFLIGHT_PROCESSING_WORKERS', 1)))
    : poolSize({ jobMemoryBytes: mb('INFLIGHT_PROCESSING_JOB_MB', 1500) * 1_000_000 });
  // The native develop spreads one photo over every CPU, so one photo alone is as fast as it can be; when several run,
  // they share the CPUs (INFLIGHT_DEVELOP_THREADS bounds each one if that ever measures better).
  const threads = Math.max(0, Math.floor(mb('INFLIGHT_DEVELOP_THREADS', 0) || 0)) || availableParallelism();
  // The WebAssembly is also given to native workers when present: it makes the half-size edit previews.
  const pool = new ProcessingPool(workers, { native, threads, wasmPath: wasmReady ? wasmPath : null });
  const processor: Processor = {
    concurrency: workers, developer: native ? 'native' : 'wasm',
    get msPerMegapixel() { return pool.msPerMegapixel; },
    run: (header, original) => pool.run(header, original),
    ...(wasmReady ? { developHalf: (original: Uint8Array) => pool.developHalf(original) } : {}),
  };
  const server = createProcessingServer({
    processor, token, maxInputBytes, directMaxBytes,
    allowedOrigins: (process.env.INFLIGHT_PROCESSING_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    publicUrl: process.env.INFLIGHT_PROCESSING_PUBLIC_URL?.trim() || null,
  });
  server.listen(port, host, () => console.log(
    `InFlight processing service listening on ${host}:${port}${token ? ' (token required)' : ''}: ${workers} at once, ${native ? `native develop (${threads} threads each)` : 'WebAssembly develop'}${wasmReady ? ', edit previews' : ''}`,
  ));
  const stop = () => server.close(() => { void pool.close().then(() => process.exit(0)); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

void main();
