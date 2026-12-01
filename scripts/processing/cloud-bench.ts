/**
 * Cloud analyse at shoot scale: how long the processing service takes to run the V3 subject models on hundreds to
 * thousands of photos, sent the way the app sends them (src/providers/cloudAnalyse.ts: one model per request, the
 * preview as JPEG, the app's own wire format) and as wide as the app's cloud lane (src/v3/engine/pipelineScheduler.ts).
 *
 * Per photo, in the pipeline's order (src/v3/engine/pipeline.ts): subject boxes, then labels. For the best photos
 * (`--best`, default a tenth): the outline (SAM 2.1) and species (BioCLIP 2) too, from the box the service found.
 * The photos are CC0 Commons pictures (scripts/v3/subject-photos.mjs, never committed), shrunk to the preview size and
 * repeated to make up the count. Never the owner's photos.
 *
 *   INFLIGHT_PROCESSING_TOKEN=... node --import tsx scripts/processing/cloud-bench.ts \
 *     --endpoint https://inflight-processing-yfzmbwvixq-nw.a.run.app --photos 200 --lanes 32 [--best 20] [--edge 1024] [--out result.json]
 *
 * Prints one JSON line: wall times (first photo, first 200, all), requests per second, latency percentiles, the
 * service's own model times, refusals and failures. Nothing about a photo is logged by the service.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { ANALYSE_PATH, encodeAnalyseRequest, type AnalyseAnswer, type AnalyseTask } from '../../src/core/analyseWire';
import { drawScaled } from '../../services/processing/src/analysePixels';
import { PHOTO_DIR, SUBJECT_PHOTOS } from '../v3/subject-photos.mjs';

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const endpoint = arg('endpoint', process.env.INFLIGHT_PROCESSING_URL ?? '').replace(/\/+$/, '');
const photos = Number(arg('photos', '200'));
const lanes = Number(arg('lanes', '32'));
const best = Number(arg('best', String(Math.round(photos / 10))));
// The app's model preview is at most 512 px (engine.ts previewPicture).
const edge = Number(arg('edge', '512'));
const out = arg('out', '');
const token = process.env.INFLIGHT_PROCESSING_TOKEN ?? '';
if (!endpoint || !token) { console.error('Needs --endpoint and INFLIGHT_PROCESSING_TOKEN.'); process.exit(2); }

/** The CC0 pictures as the app's previews: at most `edge` px on the long side, JPEG quality 92 (PREVIEW_QUALITY). */
function previews() {
  return SUBJECT_PHOTOS.map((entry) => {
    const bytes = new Uint8Array(readFileSync(join(PHOTO_DIR, entry.file)));
    const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    const full = { rgba: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength), width: decoded.width, height: decoded.height };
    const scale = Math.min(1, edge / Math.max(full.width, full.height));
    const width = Math.round(full.width * scale);
    const height = Math.round(full.height * scale);
    const rgba = drawScaled(full, 0, 0, full.width, full.height, width, height);
    const data = jpeg.encode({ data: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), width, height }, 92).data;
    return { file: entry.file, width, height, jpeg: new Uint8Array(data) };
  });
}

const sample = previews();
let inFlight = 0;
// Two queues, as the app's urgency order: the best photos' requests go before the rest's.
const waiters: { high: (() => void)[]; low: (() => void)[] } = { high: [], low: [] };
const slot = async (high: boolean) => {
  while (inFlight >= lanes) await new Promise<void>((resolve) => (high ? waiters.high : waiters.low).push(resolve));
  inFlight += 1;
};
const free = () => { inFlight -= 1; (waiters.high.shift() ?? waiters.low.shift())?.(); };

const latency: Record<string, number[]> = {};
const runMs: Record<string, number[]> = {};
const queuedMs: number[] = [];
const statuses: Record<string, number> = {};
let failures = 0;

async function ask(task: AnalyseTask, picture: typeof sample[number], high: boolean, extra: Record<string, unknown> = {}): Promise<AnalyseAnswer | null> {
  await slot(high);
  const t0 = performance.now();
  try {
    const response = await fetch(`${endpoint}${ANALYSE_PATH}`, {
      method: 'POST',
      body: encodeAnalyseRequest({ ...extra, tasks: [task], image: { format: 'jpeg', width: picture.width, height: picture.height } }, picture.jpeg) as BodyInit,
      headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${token}` },
    });
    statuses[response.status] = (statuses[response.status] ?? 0) + 1;
    if (!response.ok) { failures += 1; await response.arrayBuffer().catch(() => null); return null; }
    const answer = await response.json() as AnalyseAnswer;
    (latency[task] ??= []).push(performance.now() - t0);
    const fact = answer.models?.[task];
    if (fact?.state === 'ran' && Number.isFinite(fact.runMs)) (runMs[task] ??= []).push(fact.runMs!);
    if (Number.isFinite(answer.timings?.queuedMs)) queuedMs.push(answer.timings.queuedMs!);
    if (!fact || (fact.state !== 'ran' && fact.state !== 'skipped')) failures += 1;
    return answer;
  } catch {
    failures += 1;
    statuses.network = (statuses.network ?? 0) + 1;
    return null;
  } finally {
    free();
  }
}

const done: number[] = [];
const bestDone: number[] = [];
const start = performance.now();
async function photo(i: number) {
  const picture = sample[i % sample.length];
  const high = i < best;
  const boxes = await ask('boxes', picture, high);
  const labels = await ask('labels', picture, high);
  if (high) {
    const top = boxes?.results.boxes?.slice().sort((a, b) => b.score - a.score)[0]?.box ?? { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
    await Promise.all([
      ask('outline', picture, true, { box: top, afBox: null, score: 0.8 }),
      ask('species', picture, true, { box: top, subjectLabels: labels?.results.labels ?? null, detectorLabel: boxes?.results.boxes?.[0]?.label ?? null }),
    ]);
    bestDone.push(performance.now() - start);
  }
  done.push(performance.now() - start);
}

// The best photos first (the app's urgency order: picks and best before the rest), then everything else.
await Promise.all(Array.from({ length: photos }, (_, i) => photo(i)));
const total = performance.now() - start;
done.sort((a, b) => a - b);
const pct = (values: number[], p: number) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
};
const requests = Object.values(statuses).reduce((a, b) => a + b, 0);
const result = {
  at: new Date().toISOString(), endpoint, photos, best, lanes, edge,
  previewKB: Math.round(sample.reduce((a, s) => a + s.jpeg.byteLength, 0) / sample.length / 1024),
  wallSeconds: {
    firstPhoto: +(done[0] / 1000).toFixed(1),
    // Every one of the best photos with all four models (boxes, labels, outline, species).
    bestAll: bestDone.length ? +(Math.max(...bestDone) / 1000).toFixed(1) : null,
    first200: done.length >= 200 ? +(done[199] / 1000).toFixed(1) : null,
    all: +(total / 1000).toFixed(1),
  },
  photosPerMinute: Math.round(photos / (total / 60_000)),
  requests, requestsPerSecond: +(requests / (total / 1000)).toFixed(1), statuses, failures,
  latencyMs: Object.fromEntries(Object.entries(latency).map(([task, v]) => [task, { p50: pct(v, 0.5), p95: pct(v, 0.95), n: v.length }])),
  serviceRunMs: Object.fromEntries(Object.entries(runMs).map(([task, v]) => [task, { p50: pct(v, 0.5), p95: pct(v, 0.95) }])),
  serviceQueuedMs: { p50: pct(queuedMs, 0.5), p95: pct(queuedMs, 0.95) },
};
console.log(JSON.stringify(result));
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
