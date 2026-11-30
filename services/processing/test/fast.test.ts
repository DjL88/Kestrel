/**
 * The fast path: two-step uploads through signed addresses (for RAWs larger than one request may carry), the worker
 * pool (several photos at once, bounded by CPUs and memory), and the native develop when it has been built.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createProcessingServer, KEPT_COPY_HEADER, type Processor } from '../src/server';
import { AddressSigner, MemoryBlobStore } from '../src/uploads';
import { ProcessingPool, poolSize } from '../src/pool';
import { NativeDeveloper } from '../src/develop';
import { encodeProcessingRequest, encodeUploadedJob, parseResultFacts, parseUploadedJobAnswer, parseUploadTicket, RESULT_HEADER } from '../../../src/core/processingWire';
import { DEFAULT_EDIT, type PhotoEdit } from '../../../src/core/photoEdits';
import { instantiateRawWasm } from '../../../src/providers/wasiShim';

const WASM = new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url);
const DNG = new URL('../../../tests/fixtures/synthetic-z8.dng', import.meta.url);
const NATIVE = fileURLToPath(new URL('../../../crates/kestrel-raw/target/release/inflight-develop16', import.meta.url));
const skip = !existsSync(WASM) && 'the RAW WebAssembly is not built in this checkout (npm run raw:wasm)';
const TOKEN = 'fast-test-token';
const recipe: PhotoEdit = { ...DEFAULT_EDIT, exposure: 0.4, contrast: 0.2 };
const header = { kind: 'develop' as const, recipe, output: { format: 'tiff16' as const, longEdge: null, quality: 1 } };
const dng = () => new Uint8Array(readFileSync(DNG));

let pool: ProcessingPool | null = null;
let server: Server;
let base = '';

before(async () => {
  if (skip) return;
  pool = new ProcessingPool(2, { native: null, threads: 1, wasmPath: fileURLToPath(WASM) });
  const processor: Processor = { concurrency: 2, developer: 'wasm', get msPerMegapixel() { return pool!.msPerMegapixel; }, run: (h, o) => pool!.run(h, o) };
  // directMaxBytes below the fixture's size, so it must go in two steps (as a 50 MB RAW does on Cloud Run).
  server = createProcessingServer({ processor, token: TOKEN, maxInputBytes: 5_000_000, directMaxBytes: 1_000 });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await pool?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
});

const auth = { authorization: `Bearer ${TOKEN}` };

test('pool size is bounded by CPUs and by memory, and is at least one', () => {
  assert.equal(poolSize({ cpus: 8, memoryBytes: 64e9, jobMemoryBytes: 1.5e9 }), 8);
  assert.equal(poolSize({ cpus: 8, memoryBytes: 4e9, jobMemoryBytes: 1.5e9 }), 2);
  assert.equal(poolSize({ cpus: 8, memoryBytes: 1e9, jobMemoryBytes: 1.5e9 }), 1);
  assert.equal(poolSize({ cpus: 32, memoryBytes: 64e9, jobMemoryBytes: 1e9, max: 4 }), 4);
});

test('signed addresses: right method, right key, not expired, not altered', () => {
  const signer = new AddressSigner(Buffer.alloc(32, 7));
  const address = signer.address('http://127.0.0.1:1', 'PUT', 'u_abc', 2_000);
  const url = new URL(address.url);
  assert.equal(signer.check('PUT', url.pathname, url.searchParams, 1_000), 'u_abc');
  assert.equal(signer.check('GET', url.pathname, url.searchParams, 1_000), null, 'a PUT address cannot be read');
  assert.equal(signer.check('PUT', url.pathname, url.searchParams, 2_000), null, 'expired');
  assert.equal(signer.check('PUT', url.pathname.replace('u_abc', 'u_abd'), url.searchParams, 1_000), null);
  const later = new URLSearchParams(url.searchParams); later.set('expires', '9999999');
  assert.equal(signer.check('PUT', url.pathname, later, 1_000), null, 'the expiry is signed');
  assert.equal(new AddressSigner().check('PUT', url.pathname, url.searchParams, 1_000), null, 'another secret');
});

test('the blob store keeps to its memory budget and forgets what expired', () => {
  let now = 0;
  const store = new MemoryBlobStore(100, () => now);
  assert.equal(store.reserve('u_a', 60, 10), true);
  assert.equal(store.reserve('u_b', 60, 10), false, 'over budget');
  assert.equal(store.put('u_a', new Uint8Array(61)), false, 'larger than reserved');
  assert.equal(store.put('u_a', new Uint8Array(50)), true);
  assert.equal(store.put('u_a', new Uint8Array(50)), false, 'written once');
  assert.equal(store.take('u_a')?.byteLength, 50);
  now = 10;
  assert.equal(store.take('u_a'), null, 'expired');
  assert.equal(store.reserve('u_b', 60, 20), true, 'room again after the sweep');
});

test('two steps: upload to a signed address, run the job, fetch the result once; same bytes as one request', { skip }, async () => {
  // Too large for one request on this service: told to use two steps, before the photo is processed.
  const direct = await fetch(`${base}/v1/process`, { method: 'POST', headers: auth, body: encodeProcessingRequest(header, dng()) as BodyInit }).then((r) => r.status, () => 'reset');
  assert.ok(direct === 413 || direct === 'reset', String(direct));
  const about = await (await fetch(`${base}/v1/about`)).json() as { directMaxBytes: number; uploads: boolean; concurrency: number };
  assert.deepEqual([about.directMaxBytes, about.uploads, about.concurrency], [1_000, true, 2]);

  assert.equal((await fetch(`${base}/v1/uploads`, { method: 'POST', body: JSON.stringify({ bytes: 10 }) })).status, 401, 'token first');
  assert.equal((await fetch(`${base}/v1/uploads`, { method: 'POST', headers: auth, body: JSON.stringify({ bytes: 6_000_000 }) })).status, 413);
  const asked = await fetch(`${base}/v1/uploads`, { method: 'POST', headers: auth, body: JSON.stringify({ bytes: dng().byteLength }) });
  assert.equal(asked.status, 201);
  const ticket = parseUploadTicket(await asked.json());
  assert.ok(ticket);
  assert.ok(!ticket.url.includes(TOKEN), 'the token never rides in an address');
  // The signature is the permission: a tampered address is refused; the right one takes the bytes once.
  assert.equal((await fetch(ticket.url.replace('signature=', 'signature=x'), { method: 'PUT', body: dng() as BodyInit })).status, 403);
  assert.equal((await fetch(ticket.url, { method: 'PUT', body: dng() as BodyInit })).status, 201);
  assert.equal((await fetch(ticket.url, { method: 'PUT', body: dng() as BodyInit }).then((r) => r.status, () => 409)), 409);

  const ran = await fetch(`${base}/v1/jobs`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: encodeUploadedJob(header, ticket.id) });
  assert.equal(ran.status, 200);
  assert.equal(ran.headers.get(KEPT_COPY_HEADER), 'until-fetched');
  const answer = parseUploadedJobAnswer(await ran.json());
  assert.ok(answer);
  assert.deepEqual([answer.facts.width, answer.facts.height, answer.result.contentType], [64, 96, 'image/tiff']);
  // The upload went when the job started: running it again finds nothing.
  assert.equal((await fetch(`${base}/v1/jobs`, { method: 'POST', headers: auth, body: encodeUploadedJob(header, ticket.id) })).status, 404);

  const got = await fetch(answer.result.url);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get(KEPT_COPY_HEADER), 'false');
  const bytes = new Uint8Array(await got.arrayBuffer());
  assert.equal(bytes.byteLength, answer.result.bytes);
  assert.equal((await fetch(answer.result.url)).status, 410, 'fetched once, then forgotten');

  // The same as the one-request route on a service that takes it directly.
  const one = createProcessingServer({ wasm: new WebAssembly.Module(readFileSync(WASM)), maxInputBytes: 5_000_000 });
  await new Promise<void>((resolve) => one.listen(0, '127.0.0.1', resolve));
  try {
    const r = await fetch(`http://127.0.0.1:${(one.address() as AddressInfo).port}/v1/process`, { method: 'POST', body: encodeProcessingRequest(header, dng()) as BodyInit });
    assert.equal(r.status, 200);
    assert.deepEqual(parseResultFacts(r.headers.get(RESULT_HEADER)), answer.facts);
    const direct = new Uint8Array(await r.arrayBuffer());
    assert.ok(direct.byteLength === bytes.byteLength && direct.every((b, i) => b === bytes[i]), 'byte-identical');
  } finally { await new Promise<void>((resolve) => one.close(() => resolve())); }
});

test('the pool runs photos at the same time, and a bad one does not stop the others', { skip }, async () => {
  const runs = [pool!.run(header, dng()), pool!.run(header, new Uint8Array([1, 2, 3, 4])), pool!.run(header, dng())];
  const [a, bad, c] = await Promise.allSettled(runs);
  assert.equal(a.status, 'fulfilled');
  assert.equal(c.status, 'fulfilled');
  assert.equal(bad.status, 'rejected');
  assert.match(String((bad as PromiseRejectedResult).reason?.message), /could not be read/);
  if (a.status === 'fulfilled' && c.status === 'fulfilled') assert.deepEqual(a.value.bytes, c.value.bytes);
  assert.ok(pool!.msPerMegapixel !== null && pool!.msPerMegapixel > 0);
});

const nativeSkip = skip || (!existsSync(NATIVE) && 'the native inflight-develop16 is not built (cargo build --release --bin inflight-develop16)');
test('the native develop gives the same 16-bit samples as the WebAssembly the app runs', { skip: nativeSkip }, async () => {
  const native = await new NativeDeveloper(NATIVE).develop16(dng());
  const wasm = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  const bytes = wasm.develop16(dng());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.deepEqual([native.width, native.height], [view.getUint32(0, true), view.getUint32(4, true)]);
  const samples = new Uint16Array(bytes.buffer.slice(bytes.byteOffset + 8, bytes.byteOffset + bytes.byteLength));
  assert.equal(native.data.length, samples.length);
  assert.ok(native.data.every((v, i) => v === samples[i]), 'every sample identical');
  await assert.rejects(new NativeDeveloper(NATIVE).develop16(new Uint8Array([1, 2, 3])), /could not be read/);
  assert.equal(spawnSync(NATIVE, [], { input: Buffer.alloc(0) }).status, 1);
});
