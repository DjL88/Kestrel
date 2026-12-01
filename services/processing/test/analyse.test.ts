/**
 * POST /v1/analyse with tiny stand-in models (a few bytes each, pinned by their own SHA-256 in a test catalogue) and a
 * stand-in runtime, so it runs anywhere without the real weights. The real models are exercised by
 * tests/v3-cloud-analyse.spec.ts when their files are present.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { createProcessingServer } from '../src/server';
import { Analyser, analyseSlots, type AnalyseRuntime, type GraphSession } from '../src/analyse';
import { fetchPinned, type ServiceModel } from '../src/analyseModels';
import { drawScaled } from '../src/analysePixels';
import { encodeAnalyseRequest, type AnalyseAnswer, type AnalyseRequestHeader } from '../../../src/core/analyseWire';
import type { LabelVectorFile } from '../../../src/core/subjectLabels';

const TOKEN = 'test-token-not-a-secret';
const VECTORS = JSON.parse(readFileSync(new URL('../../../src/assets/siglip2/vectors.json', import.meta.url), 'utf8')) as LabelVectorFile;
const aircraft = VECTORS.labels.find((l) => l.id === 'aircraft')!.v;

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const dir = mkdtempSync(join(tmpdir(), 'inflight-analyse-'));

/** A stand-in "model" file: a few bytes, pinned like a real one. */
function standIn(task: ServiceModel['task'], id: string, roles: string[], write = true): ServiceModel {
  const files = roles.map((role) => {
    const text = `stand-in ${id} ${role}`;
    if (write) { mkdirSync(join(dir, id), { recursive: true }); writeFileSync(join(dir, id, `${role}.onnx`), text); }
    return { role, disk: `${role}.onnx`, sha256: sha(text), bytes: Buffer.byteLength(text), sources: [] };
  });
  return { task, id, version: `stand-in ${id}`, files, memoryMB: 1 };
}

const catalogue: ServiceModel[] = [
  standIn('labels', 'labels-standin', ['model']),
  standIn('boxes', 'boxes-standin', ['model']),
  standIn('outline', 'outline-standin', ['encoder', 'decoder'], false), // never written: unavailable
  standIn('species', 'species-standin', ['model', 'labels']),
];

let loads = 0;
let gate: Promise<void> | null = null;
const runtime: AnalyseRuntime = {
  async load(model) {
    loads += 1;
    const session: GraphSession = {
      async run(feeds) {
        if (gate) await gate;
        if (model.task === 'labels') {
          assert.deepEqual(feeds.pixel_values.dims, [1, 3, 224, 224]);
          return { pooler_output: { data: Float32Array.from(aircraft), dims: [1, 768] } };
        }
        assert.deepEqual(feeds.pixel_values.dims, [1, 3, 384, 384]);
        return { logits: { data: new Float32Array(300 * 91).fill(-10), dims: [1, 300, 91] }, pred_boxes: { data: new Float32Array(300 * 4).fill(0.5), dims: [1, 300, 4] } };
      },
    };
    return { model: session };
  },
};

let analyser: Analyser;
let server: Server;
let base = '';

before(async () => {
  analyser = new Analyser({ dir, runtime, catalogue, slots: 1, maxWaiting: 0, labelVectors: async () => VECTORS });
  server = createProcessingServer({ wasm: new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])), token: TOKEN, maxInputBytes: 1_000_000, analyser });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((resolve) => server.close(() => { rmSync(dir, { recursive: true, force: true }); resolve(); })));

/** A small synthetic preview: a grey sky with a dark shape. */
function preview(width = 64, height = 48): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4, inside = x > 20 && x < 44 && y > 16 && y < 32;
    data[i] = inside ? 40 : 180; data[i + 1] = inside ? 40 : 190; data[i + 2] = inside ? 40 : 210; data[i + 3] = 255;
  }
  return new Uint8Array(jpeg.encode({ data, width, height }, 90).data);
}

const body = (header: Omit<AnalyseRequestHeader, 'protocol'>, image = preview()) => encodeAnalyseRequest(header, image);
const post = (bytes: Uint8Array, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
  fetch(`${base}/v1/analyse`, { method: 'POST', body: bytes as BodyInit, headers: { 'content-type': 'application/octet-stream', ...headers } });
const image = { format: 'jpeg' as const, width: 64, height: 48 };

test('says which models it has, by id and pinned version, and nothing about anyone', async () => {
  const about = await (await fetch(`${base}/v1/analyse`)).json() as { models: { task: string; id: string; available: boolean }[]; concurrency: number };
  assert.equal(about.concurrency, 1);
  assert.deepEqual(about.models.map((m) => [m.task, m.available]), [['labels', true], ['boxes', true], ['outline', false], ['species', true]]);
  // The router in the app (routeStage 'analyse') reads the stage and the models present from /v1/about.
  const general = await (await fetch(`${base}/v1/about`)).json() as { stages: string[]; models: string[] };
  assert.ok(general.stages.includes('analyse'));
  assert.deepEqual(general.models, ['labels-standin', 'boxes-standin', 'species-standin']);
});

test('labels and boxes come back as results only, with the model, its SHA-256 and timings; nothing is kept', async () => {
  const response = await post(body({ tasks: ['labels', 'boxes'], image }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-inflight-kept-copy'), 'false');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const answer = await response.json() as AnalyseAnswer;
  assert.equal(answer.keptCopy, false);
  assert.equal(answer.results.labels?.[0]?.label, 'aircraft');
  assert.deepEqual(answer.results.boxes, []);
  assert.equal(answer.models.labels?.state, 'ran');
  assert.equal(answer.models.labels?.sha256.model, catalogue[0].files[0].sha256);
  assert.ok(Number.isFinite(answer.models.labels?.runMs) && Number.isFinite(answer.timings.totalMs));
});

test('a model that is not present is reported unavailable, never faked', async () => {
  const answer = await (await post(body({ tasks: ['outline'], image, box: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } }))).json() as AnalyseAnswer;
  assert.equal(answer.results.outline, null);
  assert.equal(answer.models.outline?.state, 'unavailable');
});

test('species never runs on a subject that is not living (here the labels say aircraft)', async () => {
  const answer = await (await post(body({ tasks: ['labels', 'species'], image, box: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } }))).json() as AnalyseAnswer;
  assert.equal(answer.models.species?.state, 'skipped');
  assert.equal(answer.results.species, null);
});

test('each model is loaded once per process', async () => {
  const before = loads;
  for (let i = 0; i < 3; i += 1) assert.equal((await post(body({ tasks: ['labels'], image }))).status, 200);
  assert.equal(loads, before);
});

test('no token: refused before a single byte of the preview is read', async () => {
  // Headers promise a body that is never sent: the answer must still come.
  const status = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(`${base}/v1/analyse`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': '200000' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', reject);
    req.write(new Uint8Array(10));
  });
  assert.equal(status, 401);
  assert.equal((await post(body({ tasks: ['labels'], image }), { authorization: 'Bearer wrong' })).status, 401);
});

test('refusals in plain words: not a request, a full-size photo, no box, too large', async () => {
  const bad = await post(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
  assert.equal(bad.status, 400);
  assert.match((await bad.json() as { error: { message: string } }).error.message, /Not an InFlight analysis request/);
  const big = await post(body({ tasks: ['labels'], image: { format: 'jpeg', width: 6000, height: 4000 } }));
  assert.equal(big.status, 400);
  assert.match((await big.json() as { error: { message: string } }).error.message, /small preview/);
  const noBox = await post(body({ tasks: ['outline'], image }));
  assert.equal(noBox.status, 400);
  const wrongSize = await post(body({ tasks: ['labels'], image: { format: 'jpeg', width: 100, height: 48 } }));
  assert.equal(wrongSize.status, 400);
  // Promise 5 MB without sending it: the service answers 413 and then drops the connection unread. Sending the whole body
  // with fetch races that drop, and on Windows the reset discards the 413 the client had already been sent.
  const huge = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(`${base}/v1/analyse`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/octet-stream', 'content-length': '5000000' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', reject);
    req.write(new Uint8Array(10));
  });
  assert.equal(huge, 413);
});

test('photos at once are bounded: with one slot and no queue, a second preview is told the service is busy', async () => {
  let open!: () => void;
  gate = new Promise<void>((resolve) => { open = resolve; });
  const first = post(body({ tasks: ['labels'], image }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const second = await post(body({ tasks: ['labels'], image }));
  assert.equal(second.status, 503);
  assert.equal(second.headers.get('retry-after'), '5');
  gate = null;
  open();
  assert.equal((await first).status, 200);
});

test('a model file changed on disk is refused at load, not run', async () => {
  const fresh = new Analyser({ dir, runtime, catalogue, slots: 1, labelVectors: async () => VECTORS });
  writeFileSync(join(dir, 'boxes-standin', 'model.onnx'), 'tampered');
  const answer = await fresh.analyse({ protocol: 1, tasks: ['boxes'], image }, preview());
  assert.equal(answer.models.boxes?.state, 'unavailable');
  assert.equal(answer.results.boxes, null);
});

test('fetchPinned keeps a file only when its size and SHA-256 match the pin, and tries the next source', async () => {
  const model = standIn('labels', 'fetch-standin', ['model'], false);
  const good = 'stand-in fetch-standin model';
  model.files[0].sources = ['https://first.invalid/x', 'https://second.invalid/x'];
  const answers: Record<string, string> = { 'https://first.invalid/x': 'not the pinned bytes!!!!!!!!', 'https://second.invalid/x': good };
  const fake = (async (url: string) => new Response(answers[url])) as unknown as typeof fetch;
  assert.equal(await fetchPinned(dir, model, model.files[0], fake), 'https://second.invalid/x');
  assert.equal(readFileSync(join(dir, 'fetch-standin', 'model.onnx'), 'utf8'), good);
  const none = (async () => new Response('wrong')) as unknown as typeof fetch;
  const other = standIn('labels', 'fetch-none', ['model'], false);
  other.files[0].sources = ['https://only.invalid/x'];
  assert.equal(await fetchPinned(dir, other, other.files[0], none), null);
});

test('photos at once follow the CPUs and the memory left after the models', () => {
  assert.equal(analyseSlots({ cpus: 8, memoryBytes: 16 * 2 ** 30 }), 8);
  assert.equal(analyseSlots({ cpus: 8, memoryBytes: 5 * 2 ** 30 }), 2);
  assert.equal(analyseSlots({ cpus: 2, memoryBytes: 2 * 2 ** 30 }), 1);
});

test('the resize the device does with a canvas: area average when shrinking', () => {
  const src = { rgba: new Uint8ClampedArray([0, 0, 0, 255, 200, 200, 200, 255, 0, 0, 0, 255, 200, 200, 200, 255]), width: 2, height: 2 };
  assert.deepEqual([...drawScaled(src, 0, 0, 2, 2, 1, 1)], [100, 100, 100, 255]);
});
