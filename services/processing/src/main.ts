/**
 * Starts the processing service from environment variables (never from code):
 *   PORT                               default 8787 (Cloud Run sets 8080)
 *   HOST                               default 127.0.0.1 (this computer only)
 *   INFLIGHT_PROCESSING_TOKEN          bearer token every POST must carry; required when HOST is not this computer
 *   INFLIGHT_PROCESSING_MAX_MB         largest original accepted, default 200
 *   INFLIGHT_PROCESSING_DIRECT_MB      largest original taken in one POST, default all of MAX_MB; set 32 on Cloud Run
 *   INFLIGHT_PROCESSING_ORIGINS        comma-separated web origins allowed to call from a browser
 *   INFLIGHT_PROCESSING_PUBLIC_URL     the address the app uses for this service (for signed upload addresses)
 *   INFLIGHT_PROCESSING_BUCKET         private Cloud Storage bucket for two-step uploads (bucketStore.ts); required on
 *                                      Cloud Run, where the RAW must not go through a request body; unset: in memory
 *   INFLIGHT_PROCESSING_INSTANCES      the platform's max instances, so /v1/about says how many photos the app may send at
 *                                      once in all (concurrency x instances); counted only with INFLIGHT_PROCESSING_BUCKET
 *   INFLIGHT_TICKET_KEYS               the control plane's public keys, `id=base64,...`: cloud-run tickets are accepted in
 *                                      place of the token (runTickets.ts); unset: the token only
 *   INFLIGHT_RUN_USAGE_URL             where usage reports go (the control plane's /v1/cloud/runs/usage); needed with keys
 *   INFLIGHT_RUN_USAGE_SECRET          the secret usage reports are signed with (the control plane's KCP_RUN_USAGE_SECRET)
 *   INFLIGHT_PROCESSING_WORKERS        photos at once; default min(CPUs, memory / INFLIGHT_PROCESSING_JOB_MB)
 *   INFLIGHT_PROCESSING_JOB_MB         memory one job may need at its peak, default 1500
 *   INFLIGHT_DEVELOP16                 path to the native inflight-develop16 program; default: next to this service in
 *                                      the image, else crates/kestrel-raw/target/release; "wasm" forces the WebAssembly
 *   INFLIGHT_DEVELOP_THREADS           threads for one native develop, default every CPU
 *   INFLIGHT_MODELS_DIR                folder of the analyse models (POST /v1/analyse); unset: the service does not analyse
 *   INFLIGHT_MODELS_FETCH              "1": fetch missing models from their pinned sources at start (checked by SHA-256)
 *   INFLIGHT_MODEL_MIRROR              the models bucket's checksum folder, default the public models bucket
 *   INFLIGHT_ANALYSE_PRELOAD           "0": load each model on first use instead of at start
 *   INFLIGHT_ANALYSE_SLOTS             previews analysed at once; default by CPUs and memory (analyse.ts analyseSlots)
 *   INFLIGHT_RAW_WASM                  path to kestrel_raw.wasm, default src/assets/wasm/kestrel_raw.wasm in the repository
 * Logs only that it started, where and how; never anything about a request.
 */
import { accessSync, constants, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createProcessingServer, type Processor } from './server';
import { parsePinnedKeys, TicketGate, UsageReporter } from './runTickets';
import { GcsBucketStore, openGcsBucket } from './bucketStore';
import { ProcessingPool, poolSize } from './pool';
import { Analyser } from './analyse';
import { analyseCatalogue, fetchCatalogue } from './analyseModels';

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

/** The analyse models, when INFLIGHT_MODELS_DIR is set: loaded lazily, fetched first when INFLIGHT_MODELS_FETCH=1. */
async function startAnalyser(): Promise<Analyser | null> {
  const dir = process.env.INFLIGHT_MODELS_DIR?.trim();
  if (!dir) return null;
  const { onnxRuntime } = await import('./analyseRuntime');
  const catalogue = analyseCatalogue(process.env.INFLIGHT_MODEL_MIRROR?.trim() || undefined);
  const slotsWanted = Number(process.env.INFLIGHT_ANALYSE_SLOTS);
  const probe = new Analyser({ dir, catalogue, runtime: { load: async () => ({}) }, ...(slotsWanted > 0 ? { slots: slotsWanted } : {}) });
  const threadsPerSession = Math.max(1, Math.floor(availableParallelism() / probe.slots));
  const analyser = new Analyser({ dir, catalogue, runtime: await onnxRuntime({ threadsPerSession }), slots: probe.slots });
  await analyser.about(); // which models are present, for GET /v1/about's `models`
  // Loaded before the first photo (INFLIGHT_ANALYSE_PRELOAD=0 to load on first use instead).
  if (process.env.INFLIGHT_ANALYSE_PRELOAD !== '0') {
    void analyser.preload().then((ms) => console.log(`models loaded: ${Object.entries(ms).map(([id, t]) => `${id} ${t} ms`).join(', ') || 'none present'}`));
  }
  if (process.env.INFLIGHT_MODELS_FETCH === '1') {
    // In the background: the service answers at once, and a model counts as available once its files are checked.
    void fetchCatalogue(dir, catalogue, undefined, (line) => console.log(`models: ${line}`)).then(() => analyser.refresh()).then(() => analyser.preload());
  }
  return analyser;
}

/** Cloud-run tickets, when the control plane's keys and the usage report address and secret are all set. */
function runTickets(): TicketGate | null {
  const keys = parsePinnedKeys(process.env.INFLIGHT_TICKET_KEYS);
  const url = process.env.INFLIGHT_RUN_USAGE_URL?.trim();
  const secret = process.env.INFLIGHT_RUN_USAGE_SECRET?.trim();
  if (Object.keys(keys).length === 0) return null;
  if (!url || !/^https:\/\//.test(url) || !secret) {
    console.error('INFLIGHT_TICKET_KEYS is set but INFLIGHT_RUN_USAGE_URL (https) or INFLIGHT_RUN_USAGE_SECRET is not: tickets are not accepted.');
    return null;
  }
  const reporter = new UsageReporter({ url, secret });
  reporter.start();
  // Whatever is waiting goes before the instance stops.
  process.once('SIGTERM', () => { void reporter.flush(); });
  return new TicketGate({ keys, usage: reporter });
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
    get halfMsPerMegapixel() { return pool.halfMsPerMegapixel; },
    run: (header, original) => pool.run(header, original),
    ...(wasmReady ? { developHalf: (original: Uint8Array) => pool.developHalf(original) } : {}),
  };
  const analyser = await startAnalyser();
  const bucketName = process.env.INFLIGHT_PROCESSING_BUCKET?.trim();
  let bucket: GcsBucketStore | null = null;
  if (bucketName) {
    try { bucket = new GcsBucketStore(await openGcsBucket(bucketName)); } catch {
      console.error('INFLIGHT_PROCESSING_BUCKET is set but @google-cloud/storage could not be loaded.');
      process.exit(2);
    }
  }
  const tickets = runTickets();
  const server = createProcessingServer({
    analyser, bucket, tickets,
    // Cloud Run's max instances (set beside --max-instances when deploying); counted only with the bucket.
    instances: Math.floor(mb('INFLIGHT_PROCESSING_INSTANCES', 1)),
    processor, token, maxInputBytes, directMaxBytes,
    allowedOrigins: (process.env.INFLIGHT_PROCESSING_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    publicUrl: process.env.INFLIGHT_PROCESSING_PUBLIC_URL?.trim() || null,
    // Cloud Run with --use-http2 (no 32 MiB request limit): cleartext HTTP/2 only.
    http2: process.env.INFLIGHT_PROCESSING_HTTP2 === '1',
  });
  server.listen(port, host, () => console.log(
    `InFlight processing service listening on ${host}:${port}${token ? ' (token required)' : ''}: ${workers} at once, ${native ? `native develop (${threads} threads each)` : 'WebAssembly develop'}${wasmReady ? ', edit previews' : ''}${analyser ? `; analyse ${analyser.slots} at once` : ''}; uploads ${bucket ? 'through the bucket' : 'in memory'}`,
  ));
  const stop = () => server.close(() => { void pool.close().then(() => process.exit(0)); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

void main();
