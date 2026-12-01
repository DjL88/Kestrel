import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createProcessingServer, KEPT_COPY_HEADER } from '../src/server';
import { GcsBucketStore } from '../src/bucketStore';
import { encodeProcessingRequest, encodeUploadedJob, parseUploadedJobAnswer, parseUploadTicket } from '../../../src/core/processingWire';
import { DEFAULT_EDIT, type PhotoEdit } from '../../../src/core/photoEdits';
import { startFakeBucket, type FakeBucket } from './fakeBucket';

// Two-step uploads through a private bucket (bucketStore.ts), against a stand-in bucket on this computer: the RAW goes to
// the bucket by its own signed URL and never through a request body to the service (Cloud Run: 32 MiB).
const WASM = new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url);
const DNG = new URL('../../../tests/fixtures/synthetic-z8.dng', import.meta.url); // synthetic 96 × 64 mosaic, no camera data
const skip = !existsSync(WASM) && 'the RAW WebAssembly is not built in this checkout (npm run raw:wasm)';
const TOKEN = 'bucket-test-token';
const auth = { authorization: `Bearer ${TOKEN}` };
const recipe: PhotoEdit = { ...DEFAULT_EDIT, exposure: 0.4, contrast: 0.2 };
const header = { kind: 'develop' as const, recipe, output: { format: 'tiff16' as const, longEdge: null, quality: 1 } };
const dng = () => new Uint8Array(readFileSync(DNG));

let bucket: FakeBucket;
let server: Server;
let base = '';
before(async () => {
  if (skip) return;
  bucket = await startFakeBucket();
  server = createProcessingServer({
    wasm: new WebAssembly.Module(readFileSync(WASM)), token: TOKEN, maxInputBytes: 5_000_000, directMaxBytes: 1_000, bucket: new GcsBucketStore(bucket.bucket),
    bucketResultMs: 300,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  if (skip) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await bucket.close();
});

const ask = (bytes: number) => fetch(`${base}/v1/uploads`, { method: 'POST', headers: auth, body: JSON.stringify({ bytes }) });
const run = (id: string) => fetch(`${base}/v1/jobs`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: encodeUploadedJob(header, id) });

test('with a bucket, the original goes to the bucket and the result comes back from it; the service sees only JSON', { skip }, async () => {
  const asked = await ask(dng().byteLength);
  assert.equal(asked.status, 201);
  const ticket = parseUploadTicket(await asked.json());
  assert.ok(ticket, 'the app\'s own check accepts the bucket\'s address');
  assert.ok(!ticket.url.startsWith(base), 'the upload address is the bucket, not this service');
  assert.ok(!ticket.url.includes(TOKEN));
  assert.equal((await fetch(ticket.url, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: dng() as BodyInit })).status, 200);
  assert.ok(bucket.objects.has(`uploads/${ticket.id}`));

  const ran = await run(ticket.id);
  assert.equal(ran.status, 200);
  assert.equal(ran.headers.get(KEPT_COPY_HEADER), 'until-expiry', 'the result waits in the bucket; nothing claims it is gone');
  const answer = parseUploadedJobAnswer(await ran.json());
  assert.ok(answer);
  assert.equal(bucket.objects.has(`uploads/${ticket.id}`), false, 'the original is deleted as soon as it has been read');
  assert.ok(!answer.result.url.startsWith(base), 'the result address is the bucket too');
  const bytes = new Uint8Array(await (await fetch(answer.result.url)).arrayBuffer());
  assert.equal(bytes.byteLength, answer.result.bytes);

  // The same bytes as the one-request route on a service that takes the RAW directly.
  const one = createProcessingServer({ wasm: new WebAssembly.Module(readFileSync(WASM)), maxInputBytes: 5_000_000 });
  await new Promise<void>((resolve) => one.listen(0, '127.0.0.1', resolve));
  try {
    const r = await fetch(`http://127.0.0.1:${(one.address() as AddressInfo).port}/v1/process`, { method: 'POST', body: encodeProcessingRequest(header, dng()) as BodyInit });
    const direct = new Uint8Array(await r.arrayBuffer());
    assert.ok(direct.byteLength === bytes.byteLength && direct.every((b, i) => b === bytes[i]), 'byte-identical');
  } finally { await new Promise<void>((resolve) => one.close(() => resolve())); }

  // Running it again finds nothing: the upload went when the job started.
  assert.equal((await run(ticket.id)).status, 404);
  // And the result goes once its download address has had its time.
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal([...bucket.objects.keys()].length, 0, 'nothing left in the bucket');
});

test('an object larger than the service accepts is refused, and deleted, without being read', { skip }, async () => {
  const ticket = parseUploadTicket(await (await ask(10)).json());
  assert.ok(ticket);
  // The PUT is not size-bound by its signature (the app sends only the address), so the service checks the size itself.
  assert.equal((await fetch(ticket.url, { method: 'PUT', body: new Uint8Array(5_000_001) as BodyInit })).status, 200);
  const ran = await run(ticket.id);
  assert.equal(ran.status, 413);
  assert.equal(bucket.objects.has(`uploads/${ticket.id}`), false);
});

test('a job for an upload that never arrived is refused in plain words', { skip }, async () => {
  const ticket = parseUploadTicket(await (await ask(10)).json());
  assert.ok(ticket);
  const ran = await run(ticket.id);
  assert.equal(ran.status, 404);
  assert.match((await ran.json() as { error: { message: string } }).error.message, /upload was not found/);
});

test('GET /v1/about counts every instance only when uploads go through the bucket', { skip }, async () => {
  const wasm = new WebAssembly.Module(readFileSync(WASM));
  const aboutOf = async (withBucket: boolean) => {
    const one = createProcessingServer({ wasm, token: TOKEN, maxInputBytes: 5_000_000, instances: 10, ...(withBucket ? { bucket: new GcsBucketStore(bucket.bucket) } : {}) });
    await new Promise<void>((resolve) => one.listen(0, '127.0.0.1', resolve));
    try { return await (await fetch(`http://127.0.0.1:${(one.address() as AddressInfo).port}/v1/about`)).json() as { instances?: number }; } finally {
      await new Promise<void>((resolve) => one.close(() => resolve()));
    }
  };
  assert.equal((await aboutOf(true)).instances, 10);
  // In memory, an upload and its job must meet on one instance, so the app is never told it may spread wider.
  assert.equal((await aboutOf(false)).instances, undefined);
});
