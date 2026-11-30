/**
 * Starts the processing service from environment variables (never from code):
 *   PORT                               default 8787 (Cloud Run sets 8080)
 *   HOST                               default 127.0.0.1 (this computer only)
 *   INFLIGHT_PROCESSING_TOKEN          bearer token every POST must carry; required when HOST is not this computer
 *   INFLIGHT_PROCESSING_MAX_MB         largest original accepted, default 200
 *   INFLIGHT_PROCESSING_ORIGINS        comma-separated web origins allowed to call from a browser
 *   INFLIGHT_RAW_WASM                  path to kestrel_raw.wasm, default src/assets/wasm/kestrel_raw.wasm in the repository
 * Logs only that it started and where; never anything about a request.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createProcessingServer } from './server';

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);

function main() {
  const host = process.env.HOST?.trim() || '127.0.0.1';
  const port = Number(process.env.PORT ?? 8787);
  const token = process.env.INFLIGHT_PROCESSING_TOKEN?.trim() || null;
  if (!LOCAL.has(host) && !token) {
    console.error('Refusing to listen beyond this computer without INFLIGHT_PROCESSING_TOKEN.');
    process.exit(2);
  }
  const maxMb = Number(process.env.INFLIGHT_PROCESSING_MAX_MB ?? 200);
  const wasmPath = process.env.INFLIGHT_RAW_WASM || fileURLToPath(new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url));
  let wasm: WebAssembly.Module;
  try { wasm = new WebAssembly.Module(readFileSync(wasmPath)); } catch {
    console.error('The RAW decoder (kestrel_raw.wasm) was not found. Build it with npm run raw:wasm or set INFLIGHT_RAW_WASM.');
    process.exit(2);
  }
  const server = createProcessingServer({
    wasm, token,
    maxInputBytes: Math.max(1, Math.round((Number.isFinite(maxMb) ? maxMb : 200) * 1_000_000)),
    allowedOrigins: (process.env.INFLIGHT_PROCESSING_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  });
  server.listen(port, host, () => console.log(`InFlight processing service listening on ${host}:${port}${token ? ' (token required)' : ''}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main();
