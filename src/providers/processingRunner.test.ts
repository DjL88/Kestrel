import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { DEFAULT_EDIT } from '../core/photoEdits';
import {
  confirmCloudJob, planProcessingJob, type ProcessingFile, type ProcessingServiceAbout, type ProcessingSettings,
} from '../core/processingTarget';
import type { V3ExportProgress, V3ExportRequest } from '../v3/contract';
import { createCloudRunner, createDeviceRunner, fetchServiceAbout, type ProcessingSource } from './processingRunner';
import { readProcessingSettings, saveProcessingSettings, PROCESSING_SETTINGS_KEY } from './processingSettings';
import { createProcessingServer } from '../../services/processing/src/server';
import { GcsBucketStore } from '../../services/processing/src/bucketStore';
import { startFakeBucket } from '../../services/processing/test/fakeBucket';

const WASM = new URL('../assets/wasm/kestrel_raw.wasm', import.meta.url);
const DNG = new URL('../../tests/fixtures/synthetic-z8.dng', import.meta.url);
const noWasm = !existsSync(WASM) && 'the RAW WebAssembly is not built in this checkout (npm run raw:wasm)';
const SERVICE: ProcessingServiceAbout = { service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 10_000_000, keepsCopies: false, concurrency: 1, directMaxBytes: 10_000_000, uploads: true, msPerMegapixel: null, stages: ['develop-half'] };
const dngBytes = existsSync(DNG) ? new Uint8Array(readFileSync(DNG)) : new Uint8Array(0);
const rawFile = (id: string): ProcessingFile => ({ id, name: `${id}.dng`, size: dngBytes.byteLength, isRaw: true, pixels: { width: 64, height: 96 } });
const sourceOf = (file: ProcessingFile, bytes = dngBytes): ProcessingSource => ({ file, recipe: { ...DEFAULT_EDIT, exposure: 0.4 }, read: async () => new Blob([bytes as BlobPart]) });

function memoryStore() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, map };
}

test('Settings start off; a suggested address is shown but never switches cloud on', () => {
  const store = memoryStore();
  assert.deepEqual(readProcessingSettings(store, null), { cloudEnabled: false, endpoint: null });
  assert.deepEqual(readProcessingSettings(store, 'https://suggested.example.test'), { cloudEnabled: false, endpoint: 'https://suggested.example.test' });
  assert.deepEqual(saveProcessingSettings({ cloudEnabled: true, endpoint: 'https://mine.example.test/' }, store), { cloudEnabled: true, endpoint: 'https://mine.example.test' });
  assert.deepEqual(readProcessingSettings(store, 'https://suggested.example.test'), { cloudEnabled: true, endpoint: 'https://mine.example.test' });
  store.map.set(PROCESSING_SETTINGS_KEY, '{not json');
  assert.deepEqual(readProcessingSettings(store, null), { cloudEnabled: false, endpoint: null });
  assert.equal(saveProcessingSettings({ cloudEnabled: true, endpoint: 'https://a.test' }, null).cloudEnabled, false, 'a switch-on that cannot be saved is not on');
});

test('the device runner is the V3 engine\'s own export: nothing sent', async () => {
  const asked: V3ExportRequest[] = [];
  const engine = {
    async exportPhotos(request: V3ExportRequest, onProgress: (p: V3ExportProgress) => void): Promise<V3ExportProgress> {
      asked.push(request);
      const done = { done: 3, total: 3, current: null, failed: [{ id: 'c', message: 'msgExportRawFailed' }] };
      onProgress(done);
      return done;
    },
  };
  const files = ['a', 'b', 'c'].map(rawFile);
  const plan = planProcessingJob({ kind: 'develop', files, place: 'device', settings: { cloudEnabled: false, endpoint: null } });
  const seen: number[] = [];
  const result = await createDeviceRunner(engine).run(plan, () => undefined, { onProgress: (p) => seen.push(p.done) });
  assert.deepEqual(asked, [{ photoIds: ['a', 'b', 'c'], format: 'tiff16', longEdge: null, quality: 1 }]);
  assert.deepEqual(seen, [3]);
  assert.equal(result.text, 'Ran on this device: 2 files developed, 1 failed, nothing sent, originals untouched.');
});

const ON: ProcessingSettings = { cloudEnabled: true, endpoint: 'http://127.0.0.1:9' };

test('the cloud runner touches no network without a confirmation for exactly these photos', async () => {
  let calls = 0;
  const fetchSpy = (async () => { calls += 1; throw new Error('no network expected'); }) as unknown as typeof fetch;
  const runner = createCloudRunner({ cloudStillOn: () => true, endpoint: ON.endpoint!, save: () => undefined, fetch: fetchSpy });
  const plan = planProcessingJob({ kind: 'export', files: [rawFile('a')], place: 'cloud', settings: ON, service: SERVICE });
  await assert.rejects(runner.run(plan, (id) => sourceOf(rawFile(id))), /not been confirmed/);
  const other = planProcessingJob({ kind: 'export', files: [rawFile('a'), rawFile('b')], place: 'cloud', settings: ON, service: SERVICE });
  await assert.rejects(runner.run(other, (id) => sourceOf(rawFile(id)), { consent: confirmCloudJob(plan, 1) }), /not been confirmed/);
  const off = planProcessingJob({ kind: 'export', files: [rawFile('a')], place: 'cloud', settings: { ...ON, cloudEnabled: false }, service: SERVICE });
  await assert.rejects(runner.run(off, (id) => sourceOf(rawFile(id)), { consent: null }), /switch it on in Settings/);
  assert.equal(calls, 0);
});

test('a file that changed after the person confirmed is not sent', async () => {
  let calls = 0;
  const fetchSpy = (async () => { calls += 1; throw new Error('no network expected'); }) as unknown as typeof fetch;
  const plan = planProcessingJob({ kind: 'export', files: [rawFile('a')], place: 'cloud', settings: ON, service: SERVICE });
  const result = await createCloudRunner({ cloudStillOn: () => true, endpoint: ON.endpoint!, save: () => undefined, fetch: fetchSpy })
    .run(plan, (id) => sourceOf(rawFile(id), new Uint8Array(10)), { consent: confirmCloudJob(plan, 1) });
  assert.equal(calls, 0);
  assert.deepEqual(result.receipt.failed, [{ id: 'a', reason: 'The file changed after you confirmed, so it was not sent.' }]);
  assert.equal(result.text, 'Ran in the cloud: 0 files sent, 0 returned, 1 failed, originals untouched, nothing was uploaded.');
});

test('cloud switched off in Settings after confirming: nothing is sent, and part-way the rest stays on this device', async () => {
  let calls = 0;
  const fetchSpy = (async () => { calls += 1; throw new Error('no network expected'); }) as unknown as typeof fetch;
  const plan = planProcessingJob({ kind: 'export', files: [rawFile('a'), rawFile('b')], place: 'cloud', settings: ON, service: SERVICE });
  const consent = confirmCloudJob(plan, 2);
  // Off before the job starts: refused, no request at all.
  const before = createCloudRunner({ cloudStillOn: () => false, endpoint: ON.endpoint!, save: () => undefined, fetch: fetchSpy });
  await assert.rejects(before.run(plan, (id) => sourceOf(rawFile(id)), { consent }), /switched off in Settings/);
  assert.equal(calls, 0);
  // Off after the first check: the job stops before any file goes out.
  let checks = 0;
  const midway = createCloudRunner({ cloudStillOn: () => (checks += 1) === 1, endpoint: ON.endpoint!, save: () => undefined, fetch: fetchSpy });
  const result = await midway.run(plan, (id) => sourceOf(rawFile(id)), { consent });
  assert.equal(calls, 0);
  assert.equal(result.receipt.cancelled, true);
  assert.equal(result.receipt.sent, 0);
});

test('an answer that cannot be checked is not saved', async () => {
  const fake = (async () => new Response(new Uint8Array([1, 2, 3]), {
    status: 200, headers: { 'x-inflight-result': JSON.stringify({ protocol: 2, format: 'jpeg', width: 1, height: 1, fromSensor: true, keptCopy: false }), 'x-inflight-kept-copy': 'false' },
  })) as unknown as typeof fetch;
  const saved: string[] = [];
  const plan = planProcessingJob({ kind: 'export', files: [rawFile('a')], place: 'cloud', settings: ON, service: SERVICE });
  const result = await createCloudRunner({ cloudStillOn: () => true, endpoint: ON.endpoint!, save: (_b, n) => { saved.push(n); }, fetch: fake })
    .run(plan, (id) => sourceOf(rawFile(id)), { consent: confirmCloudJob(plan, 1) });
  assert.deepEqual(saved, []);
  assert.equal(result.text, 'Ran in the cloud: 1 file sent, 0 returned, 1 failed, originals untouched, copies deleted from the service.');
});

// ---------------------------------------------------------------- against the real service on this computer

let server: Server | null = null;
let endpoint = '';
const TOKEN = 'runner-test-token';
before(async () => {
  if (noWasm) return;
  server = createProcessingServer({ wasm: new WebAssembly.Module(readFileSync(WASM)), token: TOKEN, maxInputBytes: SERVICE.maxInputBytes });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

test('end to end on this computer: plan, confirm, send, receive new files, receipt', { skip: noWasm }, async () => {
  const about = await fetchServiceAbout(endpoint);
  assert.deepEqual(about, SERVICE);
  const settings = { cloudEnabled: true, endpoint };
  const files = [rawFile('one'), rawFile('two'), { id: 'three', name: 'three.jpg', size: 100, isRaw: false }];
  const plan = planProcessingJob({ kind: 'export', files, output: { format: 'jpeg', longEdge: 48, quality: 0.9 }, place: 'cloud', settings, service: about });
  assert.equal(plan.blocked, null);
  assert.deepEqual(plan.run.map((f) => f.id), ['one', 'two']);
  const saved: { name: string; type: string; head: number[] }[] = [];
  const originals = new Map(plan.run.map((f) => [f.id, dngBytes.slice()]));
  const result = await createCloudRunner({
    endpoint, authorise: async () => TOKEN, cloudStillOn: () => true,
    save: async (blob, name) => { saved.push({ name, type: blob.type, head: [...new Uint8Array(await blob.arrayBuffer()).subarray(0, 2)] }); },
  }).run(plan, (id) => ({ ...sourceOf(rawFile(id)), read: async () => new Blob([originals.get(id)! as BlobPart]) }), { consent: confirmCloudJob(plan, Date.now()) });
  assert.deepEqual(saved, [
    { name: 'one-inflight.jpg', type: 'image/jpeg', head: [0xff, 0xd8] },
    { name: 'two-inflight.jpg', type: 'image/jpeg', head: [0xff, 0xd8] },
  ]);
  for (const bytes of originals.values()) assert.ok(bytes.every((b, i) => b === dngBytes[i]), 'originals untouched');
  assert.equal(result.text, 'Ran in the cloud: 2 files sent, 2 returned, originals untouched, copies deleted from the service. 1 chosen photo stayed on this device.');
});

// The service refuses without reading the upload and closes the socket with bytes unread. On a Windows host that close is
// a reset that can discard the 401 before the client reads it, so the runner sees "Could not reach the service". The live
// service runs on Linux behind Cloud Run's front end, so users never hit this; CI (Linux) still runs the test.
const windowsReset = process.platform === 'win32' && 'a Windows host resets the refused connection before the 401 is read';
test('end to end: without the service\'s token nothing is processed, and the receipt says so', { skip: noWasm || windowsReset }, async () => {
  const plan = planProcessingJob({ kind: 'develop', files: [rawFile('one')], place: 'cloud', settings: { cloudEnabled: true, endpoint }, service: SERVICE });
  const result = await createCloudRunner({ cloudStillOn: () => true, endpoint, save: () => assert.fail('nothing to save') })
    .run(plan, (id) => sourceOf(rawFile(id)), { consent: confirmCloudJob(plan, 1) });
  assert.deepEqual(result.receipt.failed, [{ id: 'one', reason: 'This app is not allowed to use this service.' }]);
  assert.equal(result.text, 'Ran in the cloud: 1 file sent, 0 returned, 1 failed, originals untouched, the service did not confirm deleting 1 copy.');
});

test('a file the service cannot do is made on this device instead, never silently failed', async () => {
  let calls = 0;
  const down = (async () => { calls += 1; throw new TypeError('network down'); }) as unknown as typeof fetch;
  const plan = planProcessingJob({ kind: 'export', files: [rawFile('a'), rawFile('b')], place: 'cloud', settings: ON, service: SERVICE });
  const madeHere: string[] = [];
  const result = await createCloudRunner({
    cloudStillOn: () => true, endpoint: ON.endpoint!, save: () => assert.fail('nothing comes back from the service'), fetch: down, service: SERVICE,
    fallback: async (id) => { madeHere.push(id); return id === 'b' ? 'It could not be made on this device either.' : null; },
  }).run(plan, (id) => sourceOf(rawFile(id)), { consent: confirmCloudJob(plan, 1) });
  assert.equal(calls, 2);
  assert.deepEqual(madeHere, ['a', 'b']);
  assert.equal(result.receipt.fellBack, 1);
  assert.deepEqual(result.receipt.failed, [{ id: 'b', reason: 'Could not reach the service. It could not be made on this device either.' }]);
  assert.equal(result.text, 'Ran in the cloud: 2 files sent, 0 returned, 1 made on this device instead, 1 failed, originals untouched, the service did not confirm deleting 2 copies.');
});

test('end to end: a file larger than one request goes in two steps through signed addresses', { skip: noWasm }, async () => {
  const small = createProcessingServer({ wasm: new WebAssembly.Module(readFileSync(WASM)), token: TOKEN, maxInputBytes: SERVICE.maxInputBytes, directMaxBytes: 1_000 });
  await new Promise<void>((resolve) => small.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${(small.address() as AddressInfo).port}`;
  try {
    const about = await fetchServiceAbout(at);
    assert.equal(about?.directMaxBytes, 1_000);
    const seen: string[] = [];
    const spy = ((url: string, init: RequestInit) => { seen.push(`${init.method} ${new URL(url).pathname}`); return fetch(url, init); }) as unknown as typeof fetch;
    const plan = planProcessingJob({ kind: 'develop', files: [rawFile('big')], place: 'cloud', settings: { cloudEnabled: true, endpoint: at }, service: about });
    const saved: { name: string; size: number }[] = [];
    const result = await createCloudRunner({
      endpoint: at, authorise: async () => TOKEN, cloudStillOn: () => true, service: about, fetch: spy,
      save: (blob, name) => { saved.push({ name, size: blob.size }); },
    }).run(plan, (id) => sourceOf(rawFile(id)), { consent: confirmCloudJob(plan, 1) });
    assert.deepEqual(seen.map((s) => s.replace(/\/v1\/blobs\/.*/, '/v1/blobs/…')), ['POST /v1/uploads', 'PUT /v1/blobs/…', 'POST /v1/jobs', 'GET /v1/blobs/…']);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, 'big-inflight.tif');
    assert.equal(result.text, 'Ran in the cloud: 1 file sent, 1 returned, originals untouched, copies deleted from the service.');
  } finally { await new Promise<void>((resolve) => small.close(() => resolve())); }
});

test('end to end with a bucket: the RAW and the result go by the bucket\'s own addresses, and the receipt claims no deletion', { skip: noWasm }, async () => {
  const bucket = await startFakeBucket();
  const service = createProcessingServer({
    wasm: new WebAssembly.Module(readFileSync(WASM)), token: TOKEN, maxInputBytes: SERVICE.maxInputBytes, directMaxBytes: 1_000, bucket: new GcsBucketStore(bucket.bucket),
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  try {
    const about = await fetchServiceAbout(at);
    const seen: string[] = [];
    const spy = ((url: string, init: RequestInit) => {
      seen.push(`${init.method} ${url.startsWith(at) ? 'service' : 'bucket'} ${decodeURIComponent(new URL(url).pathname).replace(/[\w-]{20,}$/, '…')}`);
      if (!url.startsWith(at)) assert.equal((init.headers as Record<string, string> | undefined)?.authorization, undefined, 'the bucket never gets the token');
      return fetch(url, init);
    }) as unknown as typeof fetch;
    const plan = planProcessingJob({ kind: 'develop', files: [rawFile('big')], place: 'cloud', settings: { cloudEnabled: true, endpoint: at }, service: about });
    const saved: string[] = [];
    const result = await createCloudRunner({ endpoint: at, authorise: async () => TOKEN, cloudStillOn: () => true, service: about, fetch: spy, save: (_b, name) => { saved.push(name); } })
      .run(plan, (id) => sourceOf(rawFile(id)), { consent: confirmCloudJob(plan, 1) });
    assert.deepEqual(seen, ['POST service /v1/uploads', 'PUT bucket /uploads/…', 'POST service /v1/jobs', 'GET bucket /results/…']);
    assert.deepEqual(saved, ['big-inflight.tif']);
    // The result waits in the bucket until its lifecycle rule removes it, so the receipt does not say it was deleted.
    assert.equal(result.text, 'Ran in the cloud: 1 file sent, 1 returned, originals untouched, the service did not confirm deleting 1 copy.');
    assert.equal([...bucket.objects.keys()].filter((k) => k.startsWith('uploads/')).length, 0, 'the original is gone from the bucket');
  } finally {
    await new Promise<void>((resolve) => service.close(() => resolve()));
    await bucket.close();
  }
});
