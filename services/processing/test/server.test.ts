import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createProcessingServer, KEPT_COPY_HEADER } from '../src/server';
import { encodeProcessingRequest, parseResultFacts, RESULT_HEADER } from '../../../src/core/processingWire';
import { DEFAULT_EDIT, type PhotoEdit } from '../../../src/core/photoEdits';
import { encodeTiff16, frameAndEditRgb16, parseRgb16 } from '../../../src/core/master16';
import { instantiateRawWasm } from '../../../src/providers/wasiShim';

const WASM = new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url);
// A 96 × 64 Bayer mosaic written by ticoraw's DNG writer, orientation 6. Synthetic: no camera data.
const DNG = new URL('../../../tests/fixtures/synthetic-z8.dng', import.meta.url);
const JPEG = new URL('../../../tests/fixtures/exif-photo.jpg', import.meta.url);
const skip = !existsSync(WASM) && 'the RAW WebAssembly is not built in this checkout (npm run raw:wasm)';
const TOKEN = 'test-token-not-a-secret';
const ORIGIN = 'https://app.example.test';

let server: Server;
let base = '';
let module: WebAssembly.Module;

before(async () => {
  if (skip) return;
  module = new WebAssembly.Module(readFileSync(WASM));
  server = createProcessingServer({ wasm: module, token: TOKEN, maxInputBytes: 5_000_000, allowedOrigins: [ORIGIN] });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

const dng = () => new Uint8Array(readFileSync(DNG));
const post = (body: Uint8Array, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
  fetch(`${base}/v1/process`, { method: 'POST', body: body as BodyInit, headers: { 'content-type': 'application/octet-stream', ...headers } });
const recipe: PhotoEdit = { ...DEFAULT_EDIT, exposure: 0.6, contrast: 0.3, denoise: 0.8 };

test('says what it can do, and nothing about anyone', { skip }, async () => {
  const response = await fetch(`${base}/v1/about`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 5_000_000, keepsCopies: false, concurrency: 1, directMaxBytes: 5_000_000, uploads: true, msPerMegapixel: null, stages: ['develop-half'] });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(await (await fetch(`${base}/healthz`)).text(), 'ok');
});

test('a develop job returns the same 16-bit TIFF the device makes from the same RAW and recipe', { skip }, async () => {
  const response = await post(encodeProcessingRequest({ kind: 'develop', recipe, output: { format: 'jpeg', longEdge: 10, quality: 0.5 } }, dng()));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get(KEPT_COPY_HEADER), 'false');
  const facts = parseResultFacts(response.headers.get(RESULT_HEADER));
  assert.deepEqual(facts, { protocol: 2, format: 'tiff16', width: 64, height: 96, fromSensor: true, keptCopy: false });
  const bytes = new Uint8Array(await response.arrayBuffer());
  // What the V3 edit worker does on the device for a full-size 16-bit TIFF: develop16 → frameAndEditRgb16 → encodeTiff16.
  const raw = await instantiateRawWasm(module);
  const device = frameAndEditRgb16(parseRgb16(raw.develop16(dng()).buffer as ArrayBuffer, true), 0, recipe, undefined);
  const expected = new Uint8Array(await encodeTiff16(device).arrayBuffer());
  assert.equal(bytes.byteLength, expected.byteLength);
  assert.ok(bytes.every((b, i) => b === expected[i]), 'byte-identical to the device pipeline');
});

test('an export job is sized and encoded as asked', { skip }, async () => {
  const response = await post(encodeProcessingRequest({ kind: 'export', recipe, output: { format: 'jpeg', longEdge: 48, quality: 0.9 } }, dng()));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(parseResultFacts(response.headers.get(RESULT_HEADER)), { protocol: 2, format: 'jpeg', width: 32, height: 48, fromSensor: true, keptCopy: false });
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual([bytes[0], bytes[1]], [0xff, 0xd8]);
});

test('no token, no processing: refused before the photo is read', { skip }, async () => {
  const body = encodeProcessingRequest({ kind: 'export', recipe, output: { format: 'jpeg', longEdge: null, quality: 0.9 } }, dng());
  const none = await post(body, {});
  assert.equal(none.status, 401);
  assert.equal(none.headers.get(KEPT_COPY_HEADER), null, 'it never read the upload, so it makes no statement about it');
  assert.equal((await post(body, { authorization: 'Bearer wrong' })).status, 401);
});

test('things it cannot do are refused in plain words', { skip }, async () => {
  const jpegOriginal = new Uint8Array(readFileSync(JPEG));
  const notRaw = await post(encodeProcessingRequest({ kind: 'export', recipe, output: { format: 'jpeg', longEdge: null, quality: 0.9 } }, jpegOriginal));
  assert.equal(notRaw.status, 422);
  assert.match((await notRaw.json() as { error: { message: string } }).error.message, /RAW file could not be read/);
  assert.equal(notRaw.headers.get(KEPT_COPY_HEADER), 'false');

  const badRecipe = await post(encodeProcessingRequest({ kind: 'export', recipe: { ...recipe, exposure: Number.NaN, wobble: 1 } as unknown as PhotoEdit, output: { format: 'jpeg', longEdge: null, quality: 0.9 } }, dng()));
  assert.equal(badRecipe.status, 422);
  assert.match((await badRecipe.json() as { error: { message: string } }).error.message, /cannot include the "wobble" adjustment/);

  const garbage = await post(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
  assert.equal(garbage.status, 400);

  // Refused from its declared length without reading it; the connection then closes, so the sender may see either the
  // 413 or a reset while it is still sending. Either way nothing was processed. (The app checks the limit first.)
  const tooBig = await post(new Uint8Array(6_000_000)).then((r) => r.status, () => 'reset');
  assert.ok(tooBig === 413 || tooBig === 'reset', String(tooBig));

  assert.equal((await fetch(`${base}/v1/process`)).status, 405);
  assert.equal((await fetch(`${base}/elsewhere`)).status, 404);
});

test('browsers may call only from allowed origins', { skip }, async () => {
  const ok = await fetch(`${base}/v1/process`, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  const about = await fetch(`${base}/v1/about`, { headers: { origin: ORIGIN } });
  assert.match(about.headers.get('access-control-expose-headers') ?? '', /x-inflight-result, x-inflight-kept-copy/);
  const other = await fetch(`${base}/v1/process`, { method: 'OPTIONS', headers: { origin: 'https://elsewhere.example.test' } });
  assert.equal(other.status, 403);
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});
