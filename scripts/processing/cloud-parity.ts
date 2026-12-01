/**
 * Parity: does the deployed processing service give the same results the app makes on the device?
 *
 * 1. Develop (exact). A synthetic RAW (scripts/processing/make-test-dng.mjs, no camera data) goes to the service the way
 *    the app sends it (processOnService: the two-step upload, through the private bucket when the service has one) for a
 *    full-size 16-bit TIFF with a recipe. The device reference is what the V3 edit worker does: the RAW WebAssembly's
 *    develop16 → frameAndEditRgb16 → encodeTiff16. Tolerance: none (byte-identical), as the raw-gate requires of the
 *    native develop.
 * 2. Subject models (within tolerance). Each CC0 Commons photo (scripts/v3/subject-photos.mjs) as the app's ≤512 px
 *    preview goes to POST /v1/analyse (onnxruntime-node, native CPU). The same preview runs here through the same
 *    analyser code on onnxruntime-web's WebAssembly backend, the runtime the app runs the models on, from the same
 *    pinned, SHA-256-checked files. Compared: the subject box (IoU ≥ 0.9, score within 0.03), the top labels (same
 *    first label, scores within 0.03), the species answer (same name, or both unknown) and the outline (≥ 97% of the
 *    grid's cells agree). The steps before and after each model are the same shared src/core code on both sides;
 *    what this checks is the model runtime and the deployment (image, model files, thread counts). Resizing in the
 *    browser (canvas) is not covered here: tests/v3-cloud-analyse-real.spec.ts does that in a real browser.
 *
 *   INFLIGHT_PROCESSING_TOKEN=... INFLIGHT_MODELS_DIR=<fetchModels.ts folder> node --import tsx scripts/processing/cloud-parity.ts \
 *     --endpoint https://inflight-processing-yfzmbwvixq-nw.a.run.app [--dng file.dng] [--out parity.json]
 *
 * Exit 0 when every comparison is within its tolerance, 1 otherwise. Prints one JSON report.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { ANALYSE_PATH, encodeAnalyseRequest, type AnalyseAnswer, type AnalyseRequestHeader, type AnalyseTask } from '../../src/core/analyseWire';
import { DEFAULT_EDIT, type PhotoEdit } from '../../src/core/photoEdits';
import { encodeTiff16, frameAndEditRgb16, parseRgb16 } from '../../src/core/master16';
import { parseServiceAbout } from '../../src/core/processingTarget';
import { processOnService } from '../../src/providers/processingRunner';
import { instantiateRawWasm } from '../../src/providers/wasiShim';
import { Analyser, type AnalyseRuntime, type GraphSession } from '../../services/processing/src/analyse';
import { drawScaled } from '../../services/processing/src/analysePixels';
import { PHOTO_DIR, SUBJECT_PHOTOS } from '../v3/subject-photos.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const endpoint = arg('endpoint', process.env.INFLIGHT_PROCESSING_URL ?? '').replace(/\/+$/, '');
const token = process.env.INFLIGHT_PROCESSING_TOKEN ?? '';
const modelsDir = process.env.INFLIGHT_MODELS_DIR ?? '';
const out = arg('out', '');
if (!endpoint || !token || !modelsDir) { console.error('Needs --endpoint, INFLIGHT_PROCESSING_TOKEN and INFLIGHT_MODELS_DIR.'); process.exit(2); }

const TOLERANCE = { boxIoU: 0.9, score: 0.03, outlineAgree: 0.97 };
const report: Record<string, unknown> = { at: new Date().toISOString(), endpoint, tolerance: TOLERANCE };
let ok = true;

// ---------------------------------------------------------------- 1. develop, byte for byte

async function developParity() {
  let dng = arg('dng', '');
  if (!dng) {
    dng = join(mkdtempSync(join(tmpdir(), 'inflight-parity-')), 'synthetic-24mp.dng');
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'processing', 'make-test-dng.mjs'), '--out', dng], { stdio: 'ignore' });
  }
  const original = new Uint8Array(readFileSync(dng));
  const recipe: PhotoEdit = { ...DEFAULT_EDIT, exposure: 0.4, contrast: 0.2, highlights: -0.3, shadows: 0.25 };
  const about = parseServiceAbout(await (await fetch(`${endpoint}/v1/about`)).json());
  if (!about) throw new Error('The service did not describe itself.');
  const t0 = performance.now();
  const answer = await processOnService(endpoint, about, {
    header: { kind: 'develop', recipe, output: { format: 'tiff16', longEdge: null, quality: 1 } }, original: new Blob([original]),
  }, { token });
  const cloudMs = performance.now() - t0;
  const t1 = performance.now();
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(join(ROOT, 'src', 'assets', 'wasm', 'kestrel_raw.wasm'))));
  const device = frameAndEditRgb16(parseRgb16(raw.develop16(original).buffer as ArrayBuffer, true), 0, recipe, undefined);
  const expected = new Uint8Array(await encodeTiff16(device).arrayBuffer());
  const deviceMs = performance.now() - t1;
  let differ = 0;
  const n = Math.min(expected.byteLength, answer.bytes.byteLength);
  for (let i = 0; i < n; i += 1) if (expected[i] !== answer.bytes[i]) differ += 1;
  const same = expected.byteLength === answer.bytes.byteLength && differ === 0;
  if (!same) ok = false;
  report.develop = {
    rawMB: +(original.byteLength / 1e6).toFixed(1), route: answer.route, size: `${answer.facts.width} x ${answer.facts.height}`,
    bytes: answer.bytes.byteLength, expectedBytes: expected.byteLength, bytesDiffer: differ, identical: same,
    keptNoCopy: answer.keptNoCopy, cloudSeconds: +(cloudMs / 1000).toFixed(1), deviceWasmSeconds: +(deviceMs / 1000).toFixed(1),
  };
}

// ---------------------------------------------------------------- 2. the models: the app's runtime here, the service there

/** onnxruntime-web's WebAssembly backend (the app's model runtime), loading each graph and its external data from disk. */
async function webRuntime(): Promise<AnalyseRuntime> {
  const ort = await import('onnxruntime-web') as unknown as {
    env: { wasm: { numThreads: number } };
    Tensor: new (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: number[]) => { data: unknown; dims: readonly number[] };
    InferenceSession: { create(bytes: Uint8Array, options: Record<string, unknown>): Promise<{ run(feeds: Record<string, unknown>, outputs?: string[]): Promise<Record<string, { data: unknown; dims: readonly number[] }>> }> };
  };
  ort.env.wasm.numThreads = 1;
  return {
    async load(_model, graphs) {
      const sessions: Record<string, GraphSession> = {};
      for (const [name, path] of Object.entries(graphs)) {
        const data = `${path}_data`;
        const base = path.split(/[\\/]/).pop()!;
        const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(path)), {
          executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3,
          ...(existsSync(data) ? { externalData: [{ path: `${base}_data`, data: new Uint8Array(readFileSync(data)) }] } : {}),
        });
        sessions[name] = {
          async run(feeds, outputs) {
            const input = Object.fromEntries(Object.entries(feeds).map(([key, value]) => [key,
              value.data instanceof BigInt64Array ? new ort.Tensor('int64', value.data, [...value.dims]) : new ort.Tensor('float32', value.data as Float32Array, [...value.dims])]));
            const result = outputs ? await session.run(input, [...outputs]) : await session.run(input);
            return Object.fromEntries(Object.entries(result).map(([key, value]) => [key, { data: value.data as Float32Array, dims: value.dims }]));
          },
        };
      }
      return sessions;
    },
  };
}

const iou = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = x * y;
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
};

async function modelParity() {
  const here = new Analyser({ dir: modelsDir, runtime: await webRuntime(), slots: 1 });
  const rows: Record<string, unknown>[] = [];
  for (const entry of SUBJECT_PHOTOS) {
    const decoded = jpeg.decode(new Uint8Array(readFileSync(join(PHOTO_DIR, entry.file))), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    const scale = Math.min(1, 512 / Math.max(decoded.width, decoded.height));
    const width = Math.round(decoded.width * scale);
    const height = Math.round(decoded.height * scale);
    const rgba = drawScaled({ rgba: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength), width: decoded.width, height: decoded.height },
      0, 0, decoded.width, decoded.height, width, height);
    const preview = new Uint8Array(jpeg.encode({ data: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), width, height }, 92).data);
    const image = { format: 'jpeg' as const, width, height };
    const both = async (header: Omit<AnalyseRequestHeader, 'protocol' | 'image'>) => {
      const response = await fetch(`${endpoint}${ANALYSE_PATH}`, {
        method: 'POST', body: encodeAnalyseRequest({ ...header, image }, preview) as BodyInit,
        headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(`${entry.file}: the service answered ${response.status}`);
      const cloud = await response.json() as AnalyseAnswer;
      const device = await here.analyse({ ...header, image, protocol: 1 } as AnalyseRequestHeader, preview);
      return { cloud, device };
    };
    const row: Record<string, unknown> = { photo: entry.file };
    const first = await both({ tasks: ['boxes', 'labels'] as AnalyseTask[] });
    const top = (a: AnalyseAnswer) => a.results.boxes?.slice().sort((p, q) => q.score - p.score)[0] ?? null;
    const cb = top(first.cloud);
    const db = top(first.device);
    row.boxes = cb && db ? { iou: +iou(cb.box, db.box).toFixed(3), score: [+cb.score.toFixed(3), +db.score.toFixed(3)], label: [cb.label, db.label] } : { cloud: !!cb, device: !!db };
    const boxOk = (!cb && !db) || (!!cb && !!db && cb.label === db.label && iou(cb.box, db.box) >= TOLERANCE.boxIoU && Math.abs(cb.score - db.score) <= TOLERANCE.score);
    const cl = first.cloud.results.labels ?? [];
    const dl = first.device.results.labels ?? [];
    row.labels = { cloud: cl[0]?.label ?? null, device: dl[0]?.label ?? null, score: [cl[0]?.score ?? null, dl[0]?.score ?? null] };
    const labelsOk = cl[0]?.label === dl[0]?.label && Math.abs((cl[0]?.score ?? 0) - (dl[0]?.score ?? 0)) <= TOLERANCE.score;
    let outlineOk = true;
    let speciesOk = true;
    if (cb) {
      const second = await both({ tasks: ['outline', 'species'] as AnalyseTask[], box: cb.box, afBox: null, score: cb.score, subjectLabels: cl, detectorLabel: cb.label });
      const co = second.cloud.results.outline;
      const dO = second.device.results.outline;
      if (co && dO && co.data.length === dO.data.length) {
        let agree = 0;
        for (let i = 0; i < co.data.length; i += 1) if ((co.data[i] >= 128) === (dO.data[i] >= 128)) agree += 1;
        row.outlineAgree = +(agree / co.data.length).toFixed(4);
        outlineOk = agree / co.data.length >= TOLERANCE.outlineAgree;
      } else { row.outlineAgree = { cloud: !!co, device: !!dO }; outlineOk = !co && !dO; }
      const name = (a: AnalyseAnswer) => (a.results.species?.answer === 'unknown' ? 'unknown' : a.results.species?.answer?.scientific ?? a.models.species?.state ?? null);
      row.species = { cloud: name(second.cloud), device: name(second.device), expected: (entry as { species?: string }).species ?? null };
      speciesOk = name(second.cloud) === name(second.device);
    }
    row.within = boxOk && labelsOk && outlineOk && speciesOk;
    if (!row.within) ok = false;
    rows.push(row);
    console.error(JSON.stringify(row));
  }
  report.models = { photos: rows.length, within: rows.filter((r) => r.within).length, rows };
}

await developParity();
console.error(JSON.stringify(report.develop));
await modelParity();
report.pass = ok;
console.log(JSON.stringify(report));
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
process.exit(ok ? 0 : 1);
