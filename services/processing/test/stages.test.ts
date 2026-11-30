/**
 * The hybrid pipeline's service stage: `POST /v1/stages/develop-half` gives the half-size 16-bit develop the web app's
 * RAW worker makes, byte for byte (the golden tolerance for this stage is zero), in one request or two steps, through
 * the app's own client (`developHalfOnService`), and nothing about the photo is kept.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createProcessingServer, KEPT_COPY_HEADER } from '../src/server';
import { STAGE_HEADER } from '../src/stages';
import { instantiateRawWasm } from '../../../src/providers/wasiShim';
import { developHalfOnService } from '../../../src/providers/hybridPipeline';
import { parseServiceAbout, serviceOffers } from '../../../src/core/processingTarget';
import { parseRgb16 } from '../../../src/core/master16';

const WASM = new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url);
const DNG = new URL('../../../tests/fixtures/synthetic-z8.dng', import.meta.url);
const skip = (!existsSync(WASM) || !existsSync(DNG)) && 'the RAW WebAssembly or the synthetic DNG is not in this checkout';
const TOKEN = 'stage-test-token';
const auth = { authorization: `Bearer ${TOKEN}` };

let module: WebAssembly.Module;
let server: Server;
let small: Server;
let base = '';
let smallBase = '';
let device: { picture: Uint8Array; fullSize: { width: number; height: number } | null };

before(async () => {
  if (skip) return;
  module = new WebAssembly.Module(readFileSync(WASM));
  // What the device makes: the same WebAssembly function the browser's RAW worker calls (developRaw16HalfInBrowser).
  const raw = await instantiateRawWasm(module);
  const half = raw.develop16Half(new Uint8Array(readFileSync(DNG)));
  device = { picture: half.picture.slice(), fullSize: half.fullSize };
  server = createProcessingServer({ wasm: module, token: TOKEN, maxInputBytes: 20_000_000 });
  // A service whose one-request limit is below the DNG's size, so the photo must go in two steps.
  small = createProcessingServer({ wasm: module, token: TOKEN, maxInputBytes: 20_000_000, directMaxBytes: 1_000 });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => small.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  smallBase = `http://127.0.0.1:${(small.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  await new Promise<void>((resolve) => (small ? small.close(() => resolve()) : resolve()));
});

test('/v1/about lists develop-half among its stages, and the router reads it', { skip }, async () => {
  const about = parseServiceAbout(await (await fetch(`${base}/v1/about`)).json());
  assert.ok(about);
  assert.deepEqual(about.stages, ['develop-half']);
  assert.equal(serviceOffers(about, 'develop-half'), true);
  assert.equal(serviceOffers(about, 'measure'), false);
  assert.equal(serviceOffers(about, 'export'), true, 'the export Job kind stands for the export stage');
});

test('develop-half: the same bytes as the device, with checkable facts and a no-copy statement', { skip }, async () => {
  const response = await fetch(`${base}/v1/stages/develop-half`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth }, body: readFileSync(DNG) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get(KEPT_COPY_HEADER), 'false');
  const facts = JSON.parse(response.headers.get(STAGE_HEADER) ?? 'null');
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.equal(facts.stage, 'develop-half');
  assert.deepEqual(facts.fullSize, device.fullSize);
  const picture = parseRgb16(bytes.buffer as ArrayBuffer, true);
  assert.equal(picture.width, facts.width);
  assert.equal(picture.height, facts.height);
  assert.equal(bytes.byteLength, device.picture.byteLength);
  assert.ok(Buffer.from(bytes).equals(Buffer.from(device.picture)), 'every 16-bit sample identical to the device develop');
});

test('the app client: one request and two steps give the device picture exactly', { skip }, async () => {
  const blob = new Blob([readFileSync(DNG)]);
  for (const at of [base, smallBase]) {
    const about = parseServiceAbout(await (await fetch(`${at}/v1/about`)).json())!;
    const half = await developHalfOnService(at, about, blob, { token: TOKEN });
    assert.ok(Buffer.from(new Uint8Array(half.picture)).equals(Buffer.from(device.picture)), `same bytes via ${at === base ? 'one request' : 'two steps'}`);
    assert.deepEqual(half.fullSize, device.fullSize);
  }
});

test('refusals: no token, a stage it does not offer, a bad upload name, an unreadable RAW', { skip }, async () => {
  const noAuth = await fetch(`${base}/v1/stages/develop-half`, { method: 'POST', body: new Uint8Array(16) });
  assert.equal(noAuth.status, 401);
  const unknown = await fetch(`${base}/v1/stages/measure`, { method: 'POST', headers: auth, body: new Uint8Array(16) });
  assert.equal(unknown.status, 404);
  const upload = await fetch(`${base}/v1/stages/develop-half`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ upload: '../../etc' }) });
  assert.equal(upload.status, 404);
  const junk = await fetch(`${base}/v1/stages/develop-half`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth }, body: new Uint8Array(4096).fill(7) });
  assert.equal(junk.status, 422);
  assert.equal(junk.headers.get(KEPT_COPY_HEADER), 'false');
  const tooBig = await fetch(`${smallBase}/v1/stages/develop-half`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth }, body: readFileSync(DNG) });
  assert.equal(tooBig.status, 413);
});

test('a service without the WebAssembly half develop does not offer the stage', { skip }, async () => {
  const bare = createProcessingServer({ processor: { concurrency: 1, developer: 'native', msPerMegapixel: null, run: () => Promise.reject(new Error('unused')) }, maxInputBytes: 1_000_000 });
  await new Promise<void>((resolve) => bare.listen(0, '127.0.0.1', resolve));
  try {
    const at = `http://127.0.0.1:${(bare.address() as AddressInfo).port}`;
    const about = parseServiceAbout(await (await fetch(`${at}/v1/about`)).json())!;
    assert.equal(serviceOffers(about, 'develop-half'), false);
    const refused = await fetch(`${at}/v1/stages/develop-half`, { method: 'POST', body: new Uint8Array(16) });
    assert.equal(refused.status, 404);
  } finally { await new Promise<void>((resolve) => bare.close(() => resolve())); }
});

test('the worker pool makes the same half-size picture in its own thread', { skip }, async () => {
  const { ProcessingPool } = await import('../src/pool');
  const { fileURLToPath } = await import('node:url');
  const pool = new ProcessingPool(1, { native: null, threads: 1, wasmPath: fileURLToPath(WASM) });
  try {
    const half = await pool.developHalf(new Uint8Array(readFileSync(DNG)));
    assert.ok(Buffer.from(half.picture).equals(Buffer.from(device.picture)));
    assert.deepEqual(half.fullSize, device.fullSize);
  } finally { await pool.close(); }
});
