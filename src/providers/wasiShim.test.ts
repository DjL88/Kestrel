import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { instantiateRawWasm, WASM_SIMD_MESSAGE, wasmSimdSupported } from './wasiShim';

const WASM = new URL('../assets/wasm/kestrel_raw.wasm', import.meta.url);
// A 96 × 64 Bayer mosaic written by ticoraw's DNG writer, orientation 6 (portrait). Synthetic: no camera data.
const DNG = new URL('../../tests/fixtures/synthetic-z8.dng', import.meta.url);

/** Width and height from a baseline or progressive JPEG's frame header. */
function jpegSize(jpeg: Uint8Array): { width: number; height: number } | null {
  let i = 2;
  while (i + 9 < jpeg.length) {
    if (jpeg[i] !== 0xff) return null;
    const marker = jpeg[i + 1];
    const length = (jpeg[i + 2] << 8) | jpeg[i + 3];
    if (marker === 0xc0 || marker === 0xc2) return { height: (jpeg[i + 5] << 8) | jpeg[i + 6], width: (jpeg[i + 7] << 8) | jpeg[i + 8] };
    i += 2 + length;
  }
  return null;
}

const skip = !existsSync(WASM) && 'the RAW WebAssembly is not built in this checkout (npm run raw:wasm)';

test('the web build develops RAW sensor data with the same code as the desktop app', { skip }, async () => {
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  const jpeg = raw.develop(new Uint8Array(readFileSync(DNG)));
  assert.deepEqual([jpeg[0], jpeg[1]], [0xff, 0xd8], 'a JPEG');
  // Full size, turned the way the camera was held: 96 × 64 sensor, orientation 6, so 64 wide and 96 tall.
  assert.deepEqual(jpegSize(jpeg), { width: 64, height: 96 });
});

test('a file the decoder cannot read is refused in plain words, and the module keeps working', { skip }, async () => {
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  assert.throws(() => raw.develop(new Uint8Array(4096)), /RAW file/);
  assert.throws(() => raw.develop(new Uint8Array(0)), /RAW file/);
  const jpeg = raw.develop(new Uint8Array(readFileSync(DNG)));
  assert.deepEqual([jpeg[0], jpeg[1]], [0xff, 0xd8]);
});

test('only Nikon High Efficiency files are reported as such', { skip }, async () => {
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  const dng = new Uint8Array(readFileSync(DNG));
  assert.equal(raw.sensorMode(dng.subarray(0, 4096), dng.length), 'other');
  assert.equal(raw.sensorMode(new Uint8Array(0), 0), 'other');
});

/**
 * Optional, owner-provided or public CC0 Nikon HE/HE* files: KESTREL_RAW_SAMPLES=<folder> npm test. Every HE NEF there
 * must be recognised from its headers (reading more only when asked) and develop to a full-size JPEG through the
 * WebAssembly build the web app and the phone shells use. Nothing is written or uploaded.
 */
const samples = process.env.KESTREL_RAW_SAMPLES;
test('owner HE/HE* files develop through the WebAssembly build', { skip: (!samples && 'KESTREL_RAW_SAMPLES not set') || skip }, async () => {
  const { readdirSync } = await import('node:fs');
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  let developed = 0;
  for (const name of readdirSync(samples!).filter((entry) => /\.nef$/i.test(entry))) {
    const bytes = new Uint8Array(readFileSync(`${samples}/${name}`));
    let mode = raw.sensorMode(bytes.subarray(0, 4 << 20), bytes.length);
    for (let size = 8 << 20; mode === 'need-more' && size <= 64 << 20; size *= 2) mode = raw.sensorMode(bytes.subarray(0, Math.min(size, bytes.length)), bytes.length);
    if (mode !== 'nikon-he' && mode !== 'nikon-he-star') continue;
    const started = performance.now();
    const size = jpegSize(raw.develop(bytes));
    assert.ok(size && size.width > 1000 && size.height > 1000, `${name}: ${JSON.stringify(size)}`);
    console.log(`${name} | ${mode} | ${size!.width}x${size!.height} | ${Math.round(performance.now() - started)}ms`);
    developed += 1;
  }
  console.log(`HE/HE* files developed through WebAssembly: ${developed}`);
});

test('the decoder reports its memory, so the worker can give it back after a big file', { skip }, async () => {
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  const before = raw.memoryBytes();
  raw.develop(new Uint8Array(readFileSync(DNG)));
  assert.ok(before > 0 && raw.memoryBytes() >= before, 'memory only grows within one instance');
});

test('the web build also gives the full 16-bit picture the JPEG was made from', { skip }, async () => {
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  const picture = raw.develop16(new Uint8Array(readFileSync(DNG)));
  const view = new DataView(picture.buffer, picture.byteOffset, picture.byteLength);
  assert.deepEqual([view.getUint32(0, true), view.getUint32(4, true)], [64, 96], 'full size, turned as the camera was held');
  assert.equal(picture.byteLength, 8 + 64 * 96 * 6);
  assert.throws(() => raw.develop16(new Uint8Array(4096)), /RAW file/);
});

test('the web build gives the 16-bit picture at half size too, for fast editing copies', { skip }, async () => {
  const module = new WebAssembly.Module(readFileSync(WASM));
  assert.ok(WebAssembly.Module.exports(module).some(e => e.name === 'kr_develop16_half'), 'the committed kestrel_raw.wasm predates kr_develop16_half: rebuild it with npm run raw:wasm');
  const raw = await instantiateRawWasm(module);
  const { picture, fullSize } = raw.develop16Half(new Uint8Array(readFileSync(DNG)));
  const view = new DataView(picture.buffer, picture.byteOffset, picture.byteLength);
  // The 96 × 64 mosaic halved to 48 × 32 (its default crop halved, rounded down), then turned as the camera was held.
  const [width, height] = [view.getUint32(0, true), view.getUint32(4, true)];
  const full = raw.develop16(new Uint8Array(readFileSync(DNG)));
  const fullView = new DataView(full.buffer, full.byteOffset, full.byteLength);
  assert.deepEqual([width, height], [Math.floor(fullView.getUint32(0, true) / 2), Math.floor(fullView.getUint32(4, true) / 2)], 'half the width and height');
  assert.ok(height > width, 'turned as the camera was held');
  // It says the full develop's size (turned too), so the app never has to guess the original's size from a half develop.
  assert.deepEqual(fullSize, { width: fullView.getUint32(0, true), height: fullView.getUint32(4, true) });
  assert.deepEqual(fullSize, { width: 64, height: 96 });
  assert.equal(picture.byteLength, 8 + width * height * 6);
  // The same picture: average brightness within 2% of the full develop's.
  const mean = (bytes: Uint8Array) => {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let sum = 0;
    const n = (bytes.byteLength - 8) / 2;
    for (let i = 0; i < n; i += 1) sum += v.getUint16(8 + i * 2, true);
    return sum / n / 65535;
  };
  assert.ok(Math.abs(mean(picture) - mean(full)) < 0.02, `same brightness: ${mean(picture)} against ${mean(full)}`);
  assert.throws(() => raw.develop16Half(new Uint8Array(4096)), /RAW file/);
});

test('the half develop keeps the 16-bit layout exactly; the full size comes from separate getters', { skip }, async () => {
  const module = new WebAssembly.Module(readFileSync(WASM));
  const names = WebAssembly.Module.exports(module).map((e) => e.name);
  assert.ok(names.includes('kr_full_width') && names.includes('kr_full_height'), 'the committed kestrel_raw.wasm predates kr_full_width: rebuild it with npm run raw:wasm');
  const raw = await instantiateRawWasm(module);
  const { picture } = raw.develop16Half(new Uint8Array(readFileSync(DNG)));
  // parseRgb16 stays strict: header, then exactly width × height × 3 samples, nothing after.
  const { parseRgb16 } = await import('../core/master16');
  const parsed = parseRgb16(picture.slice().buffer);
  assert.equal(picture.byteLength, 8 + parsed.width * parsed.height * 6);
  // After a refused file the next develop still says its own size.
  assert.throws(() => raw.develop16Half(new Uint8Array(4096)), /RAW file/);
  const again = raw.develop16Half(new Uint8Array(readFileSync(DNG)));
  assert.deepEqual(again.fullSize, { width: 64, height: 96 });
});

test('the committed WebAssembly runs the develop the app caches it under (not a stale build)', { skip }, async () => {
  // DEVELOP_VERSION keys every cached web develop. If the binary is older than the crate source, the web app would store
  // the old develop's pictures under the new version's keys, and they would stay valid after a later rebuild. Rebuild
  // with `npm run raw:wasm` whenever crates/kestrel-raw changes the develop.
  const { DEVELOP_LOOK_VERSION } = await import('../core/backgroundDevelop');
  const source = readFileSync(new URL('../../crates/kestrel-raw/src/scene_develop.rs', import.meta.url), 'utf8');
  const crate = Number(/pub const LOOK_VERSION: u32 = (\d+);/.exec(source)?.[1]);
  assert.equal(DEVELOP_LOOK_VERSION, crate, 'DEVELOP_LOOK_VERSION matches the crate source');
  const module = new WebAssembly.Module(readFileSync(WASM));
  const exported = WebAssembly.Module.exports(module).some(e => e.name === 'kr_look_version');
  assert.ok(exported, 'the committed kestrel_raw.wasm predates kr_look_version: rebuild it with npm run raw:wasm');
  const instance = await WebAssembly.instantiate(module, new Proxy({}, { get: () => new Proxy({}, { get: () => () => 0 }) }));
  assert.equal((instance.exports.kr_look_version as () => number)(), crate, 'the committed kestrel_raw.wasm runs this develop: rebuild it with npm run raw:wasm');
});

test('the decoder is built with WebAssembly SIMD, and a browser without it is told why in plain words', () => {
  // Node has SIMD, as Safari 16.4+, Chrome, Edge and Firefox do; the probe is what the worker checks first.
  assert.equal(wasmSimdSupported(), true);
  assert.ok(readFileSync(new URL('../../scripts/build-raw-wasm.mjs', import.meta.url), 'utf8').includes('target-feature=+simd128'));
  assert.ok(WASM_SIMD_MESSAGE.includes('Safari 16.4'));
  assert.match(WASM_SIMD_MESSAGE, /preview stored in the file/);
});

/** Mean, 99.9th percentile and largest difference between two `develop16` pictures of the same size, in 8-bit levels. */
function levels(a: Uint8Array, b: Uint8Array): { mean: number; p999: number; max: number } {
  const va = new DataView(a.buffer, a.byteOffset, a.byteLength), vb = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = (a.byteLength - 8) / 2;
  const d = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i += 1) { d[i] = Math.abs(va.getUint16(8 + i * 2, true) - vb.getUint16(8 + i * 2, true)) / 257; sum += d[i]; }
  d.sort();
  return { mean: sum / n, p999: d[Math.floor(n * 0.999)], max: d[n - 1] };
}

/** `rect` of a `develop16` picture, in the same layout. */
function crop16(picture: Uint8Array, x: number, y: number, w: number, h: number): Uint8Array {
  const v = new DataView(picture.buffer, picture.byteOffset, picture.byteLength);
  const width = v.getUint32(0, true);
  const out = new Uint8Array(8 + w * h * 6);
  const o = new DataView(out.buffer);
  o.setUint32(0, w, true); o.setUint32(4, h, true);
  for (let row = 0; row < h; row += 1) out.set(picture.subarray(8 + ((y + row) * width + x) * 6, 8 + ((y + row) * width + x + w) * 6), 8 + row * w * 6);
  return out;
}

test('the detail view develops only the region it shows: the same picture as the full develop there', { skip }, async () => {
  const module = new WebAssembly.Module(readFileSync(WASM));
  const names = WebAssembly.Module.exports(module).map((e) => e.name);
  for (const name of ['kr_develop16_half_settled', 'kr_region_open', 'kr_region', 'kr_region_close']) {
    assert.ok(names.includes(name), `the committed kestrel_raw.wasm predates ${name}: rebuild it with npm run raw:wasm`);
  }
  const raw = await instantiateRawWasm(module);
  assert.equal(raw.canRegion(), true);
  const file = new Uint8Array(readFileSync(DNG));
  const half = raw.develop16Half(file);
  assert.ok(half.settings && half.settings.byteLength > 4, 'the half develop gives the frame settings');
  const kept = raw.regionOpen(file, half.settings);
  assert.ok(kept.byteLength >= half.settings.byteLength, 'opening gives the settings back, with the frame noise');
  assert.deepEqual(raw.regionSize(), half.fullSize, 'the open photo says its full size');
  const full = raw.develop16(file);
  for (const [x, y, w, h] of [[0, 0, 64, 96], [10, 20, 30, 40], [50, 80, 14, 16]]) {
    const got = raw.region(x, y, w, h);
    assert.deepEqual([got.x, got.y], [x, y]);
    const d = levels(got.picture, crop16(full, x, y, w, h));
    assert.ok(d.mean < 4 && d.p999 < 10, `region ${[x, y, w, h]}: ${JSON.stringify(d)}`);
  }
  // Past the picture's edge it is clipped; outside it, refused in words.
  const edge = raw.region(60, 90, 100, 100);
  assert.deepEqual([new DataView(edge.picture.buffer).getUint32(0, true), new DataView(edge.picture.buffer).getUint32(4, true)], [4, 6]);
  assert.throws(() => raw.region(64, 0, 10, 10), /outside the picture/);
  raw.regionClose();
  assert.throws(() => raw.region(0, 0, 10, 10), /No photo is open/);
  // Settings that aren't settings are refused, never guessed.
  assert.throws(() => raw.regionOpen(file, new Uint8Array([1, 2, 3])), /settings/);
});

const Z8 = join(process.cwd(), 'raw-samples', 'Nikon_Z8_raw_14_bit_lossless_compression.NEF');
test('a 100% viewport of a 45 MP Z 8 frame develops in a fraction of the full develop (real CC0 NEF, WebAssembly)', { skip: skip || !existsSync(Z8) }, async () => {
  const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync(WASM)));
  const file = new Uint8Array(readFileSync(Z8));
  let t = performance.now();
  const half = raw.develop16Half(file);
  const halfMs = performance.now() - t;
  t = performance.now();
  raw.regionOpen(file, half.settings!);
  const openMs = performance.now() - t;
  const { width, height } = half.fullSize!;
  const [w, h] = [1440, 900];
  const [x, y] = [Math.floor(width / 2 - w / 2), Math.floor(height / 2 - h / 2)];
  t = performance.now();
  const region = raw.region(x, y, w, h);
  const regionMs = performance.now() - t;
  raw.regionClose();
  t = performance.now();
  const full = raw.develop16(file);
  const fullMs = performance.now() - t;
  const d = levels(region.picture, crop16(full, x, y, w, h));
  console.log(`[region-wasm] half ${Math.round(halfMs)} ms · open ${Math.round(openMs)} ms · region ${w}x${h} ${Math.round(regionMs)} ms · full ${Math.round(fullMs)} ms · mean ${d.mean.toFixed(3)} p99.9 ${d.p999.toFixed(2)} max ${d.max.toFixed(1)} levels`);
  assert.ok(d.mean < 4 && d.p999 < 10, JSON.stringify(d));
  assert.ok(regionMs < fullMs / 3, `the region (${Math.round(regionMs)} ms) is far quicker than the full develop (${Math.round(fullMs)} ms)`);
});
