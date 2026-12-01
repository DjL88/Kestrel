/**
 * One JPEG encoder everywhere: the native `inflight-jpeg` (when built), the WebAssembly build of the same Rust
 * (crates/kestrel-raw/src/jpeg_encode.rs) and src/core/jpegEncode.ts give the same bytes, so the service saves exactly
 * the file the app saves on any device.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NativeDeveloper, WasmDeveloper } from '../src/develop';
import { encodeJpeg } from '../../../src/core/jpegEncode';
import { rgb16ToRgba, type Rgb16Image } from '../../../src/core/master16';
import { readColourTag } from '../../../src/core/iccEmbed';
import { encodeSavedJpeg } from '../../../src/v3/engine/jpegSave';

const WASM = new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url);
const NATIVE_DIR = fileURLToPath(new URL('../../../crates/kestrel-raw/target/release/', import.meta.url));

/** A synthetic 16-bit picture with gradients, hard edges and noise; odd size so the edge blocks are padded. */
function picture(width: number, height: number): Rgb16Image {
  let s = 12345;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const data = new Uint16Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 3;
    data[i] = Math.min(65535, Math.round((x / width) * 65535 + rand() * 900));
    data[i + 1] = ((x >> 4) + (y >> 4)) % 2 ? 52000 : 6000;
    data[i + 2] = Math.round((y / height) * 65535);
  }
  return { width, height, data };
}

const pic = picture(517, 333);
const expected = encodeJpeg({ width: pic.width, height: pic.height, data: rgb16ToRgba(pic) }, 92);

test('the WebAssembly encoder gives the same bytes as the JavaScript one', { skip: !existsSync(WASM) && 'no WebAssembly in this checkout' }, async () => {
  const developer = new WasmDeveloper(new WebAssembly.Module(readFileSync(WASM)));
  const got = await developer.encodeJpeg(pic, 92);
  assert.ok(got, 'this binary has the encoder');
  assert.ok(Buffer.from(got).equals(Buffer.from(expected)));
});

test('the native encoder (inflight-jpeg beside inflight-develop16) gives the same bytes', {
  skip: !existsSync(`${NATIVE_DIR}inflight-jpeg`) && 'inflight-jpeg is not built (cargo build --release --bin inflight-jpeg)',
}, async () => {
  const developer = new NativeDeveloper(`${NATIVE_DIR}inflight-develop16`, 2);
  const got = await developer.encodeJpeg(pic, 92);
  assert.ok(got, 'the native encoder ran');
  assert.ok(Buffer.from(got).equals(Buffer.from(expected)));
});

test('a native develop without the encoder beside it says so (render.ts then uses the JavaScript encoder)', async () => {
  const developer = new NativeDeveloper('/nonexistent/inflight-develop16');
  assert.equal(await developer.encodeJpeg(pic, 92), null);
});

test('a smaller cloud file is made as the device makes it (in light, then sharpened for a screen when asked): same bytes', async () => {
  const { processOriginal } = await import('../src/render');
  const { outputPicture } = await import('../../../src/v3/engine/formatsRender');
  const { frameAndEditRgb16 } = await import('../../../src/core/master16');
  const { fitLongEdge } = await import('../../../src/v3/engine/helpers');
  const { DEFAULT_EDIT } = await import('../../../src/core/photoEdits');
  const recipe = { ...DEFAULT_EDIT, exposure: 0.3 };
  const copy = () => ({ ...pic, data: pic.data.slice() });
  const stub = { kind: 'wasm' as const, develop16: async () => copy() };
  for (const sharpen of [false, true]) {
    const cloud = await processOriginal({ kind: 'export', recipe, output: { format: 'jpeg', longEdge: 200, quality: 0.92, ...(sharpen ? { sharpen } : {}) } }, new Uint8Array(1), stub);
    const edited = frameAndEditRgb16(copy(), 0, recipe, undefined);
    const size = fitLongEdge(edited.width, edited.height, 200);
    const out = outputPicture(edited, { format: 'long2048', rect: { x: 0, y: 0, width: edited.width, height: edited.height }, width: size.width, height: size.height, fit: 'whole', sharpen });
    // The device's saved file, exactly as the edit worker makes it (jpegSave.ts: encoder, then the sRGB tag).
    const device = new Uint8Array(await (await encodeSavedJpeg(out, 0.92)).arrayBuffer());
    assert.ok(Buffer.from(cloud.bytes).equals(Buffer.from(device)), `sharpen ${sharpen}`);
    assert.equal(readColourTag(cloud.bytes).kind, 'icc', 'the cloud file says sRGB');
  }
});

test('every saved JPEG says sRGB: the device file and the cloud file, from every encoder, carry the ICC tag', async () => {
  const device = new Uint8Array(await (await encodeSavedJpeg(pic, 0.92)).arrayBuffer());
  assert.equal(readColourTag(device).kind, 'icc');
  const { processOriginal } = await import('../src/render');
  const { DEFAULT_EDIT } = await import('../../../src/core/photoEdits');
  const developers = [
    { kind: 'wasm' as const, develop16: async () => ({ ...pic, data: pic.data.slice() }) },
    ...(existsSync(WASM) ? [Object.assign(new WasmDeveloper(new WebAssembly.Module(readFileSync(WASM))), { develop16: async () => ({ ...pic, data: pic.data.slice() }) })] : []),
    ...(existsSync(`${NATIVE_DIR}inflight-jpeg`) ? [Object.assign(new NativeDeveloper(`${NATIVE_DIR}inflight-develop16`, 2), { develop16: async () => ({ ...pic, data: pic.data.slice() }) })] : []),
  ];
  for (const developer of developers) {
    const cloud = await processOriginal({ kind: 'export', recipe: DEFAULT_EDIT, output: { format: 'jpeg', quality: 0.92 } }, new Uint8Array(1), developer);
    assert.equal(readColourTag(cloud.bytes).kind, 'icc', developer.kind);
    assert.ok(Buffer.from(cloud.bytes).equals(Buffer.from(device)), `${developer.kind}: the cloud file is the device's file`);
  }
});
