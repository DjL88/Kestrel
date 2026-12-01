import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { editStageRgb16 } from '../core/master16';
import { STAGE_CASES, syntheticRgb16 } from '../core/editStageFixture';
import { stageRecipe } from '../core/editStageRecipe';
import { instantiateEditWasm, rgb16Bytes, rustStageEnabled, stageRequest } from './editStage';

const WASM = new URL('../assets/wasm/kestrel_edit.wasm', import.meta.url);

test('the Rust stage is off unless this device turned it on', () => {
  assert.equal(rustStageEnabled(null), false);
  assert.equal(rustStageEnabled({ getItem: () => null }), false);
  assert.equal(rustStageEnabled({ getItem: () => 'yes' }), false);
  assert.equal(rustStageEnabled({ getItem: (key) => (key === 'kestrel.flag.rust-stage' ? 'on' : null) }), true);
  assert.equal(rustStageEnabled({ getItem: () => { throw new Error('blocked'); } }), false);
});

test('the native request is the header length, the JSON header, then the picture', () => {
  const image = { width: 2, height: 1, data: new Uint16Array([1, 2, 3, 65535, 0, 258]) };
  const body = stageRequest({ own: 0, chroma: 0.5, chromaRadius: 1, luma: 0 }, { x: 0, y: 0, w: 1, h: 1 }, image);
  const length = new DataView(body.buffer).getUint32(0, true);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + length))), { recipe: { own: 0, chroma: 0.5, chromaRadius: 1, luma: 0 }, rect: { x: 0, y: 0, w: 1, h: 1 } });
  assert.deepEqual([...body.subarray(4 + length)], [...rgb16Bytes(image)]);
  assert.deepEqual([...rgb16Bytes(image)], [2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 3, 0, 255, 255, 0, 0, 2, 1]);
});

test('the WebAssembly stage gives the TypeScript stage within 1 in 65535, and a view equals the whole stage', { skip: !existsSync(WASM) && 'kestrel_edit.wasm not built (npm run edit:wasm)' }, async () => {
  const stage = await instantiateEditWasm(await WebAssembly.compile(readFileSync(WASM)));
  for (const c of STAGE_CASES.filter((k) => k.width * k.height <= 100_000)) {
    const input = syntheticRgb16(c.width, c.height, c.seed);
    const ts = { ...input, data: input.data.slice() };
    editStageRgb16(ts, c.edit, c.lensCentre);
    const rust = stage.stage(stageRecipe(c.edit, c.lensCentre), input);
    let max = 0;
    for (let i = 0; i < ts.data.length; i++) max = Math.max(max, Math.abs(ts.data[i] - rust.data[i]));
    assert.ok(max <= 1, `${c.name}: max |diff| ${max}`);
    const rect = { x: 5, y: 7, w: 30, h: 20 };
    const view = stage.stage(stageRecipe(c.edit, c.lensCentre), input, rect);
    for (let y = 0; y < rect.h; y++) {
      assert.deepEqual([...view.data.subarray(y * rect.w * 3, (y + 1) * rect.w * 3)], [...rust.data.subarray(((rect.y + y) * c.width + rect.x) * 3, ((rect.y + y) * c.width + rect.x + rect.w) * 3)], `${c.name} row ${y}`);
    }
  }
  assert.throws(() => stage.stage({ own: 0.5, chroma: 0, chromaRadius: 1, luma: 0 }, syntheticRgb16(12, 12, 1)), /Invalid denoise input/);
});
