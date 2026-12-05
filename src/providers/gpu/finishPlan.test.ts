import { test } from 'node:test';
import assert from 'node:assert/strict';
import { airlight, airlightFromBlocks, airlightGrid } from '../../core/dehaze';
import { CURVE_LUT_SIZE } from '../../core/curveMixer';
import { finishingPlan, grainNoise } from '../../core/finishing';
import { detailParams, editParams, encodeLinear, DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { FINISH, GPU_MAX_PIXELS, planGpuFinish, stageFits, staticTables, tilesFor, TABLE, TONE } from './finishPlan';
import { chooseFinishEngine, gpuFinishFlagOn, GPU_FINISH_FLAG_KEY } from './finishEngine';
import { compareRgb16, cpuFinish, fixturePicture, PARITY_EDITS, SELF_TEST_EDIT } from './selfTest';
import * as shaders from './finishShaders';

const edit = (fields: Partial<PhotoEdit>): PhotoEdit => ({ ...DEFAULT_EDIT, ...fields });

test('GPU stage size check: pixels, texture edge and storage binding, before anything is allocated', () => {
  const roomy = { maxTextureDimension2D: 16384, maxStorageBufferBindingSize: 1 << 30 };
  assert.deepEqual(stageFits(3840, 2160, roomy), { ok: true });
  assert.deepEqual(stageFits(8256, 5504, roomy), { ok: false, reason: 'too-large' });
  assert.deepEqual(stageFits(0, 10, roomy), { ok: false, reason: 'empty' });
  assert.deepEqual(stageFits(9000, 100, { ...roomy, maxTextureDimension2D: 8192 }), { ok: false, reason: 'too-large' });
  assert.deepEqual(stageFits(2560, 1707, { ...roomy, maxStorageBufferBindingSize: 32 << 20 }), { ok: true });
  assert.deepEqual(stageFits(3840, 2160, { ...roomy, maxStorageBufferBindingSize: 32 << 20 }), { ok: false, reason: 'too-large' });
});

test('GPU finish ladder: a failed render moves the edit picture off WebGPU', () => {
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: true, webgpu: { status: 'failed', reason: 'render-failed' }, webgl2: true }), { engine: 'webgl2', reason: 'render-failed' });
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: true, webgpu: { status: 'failed', reason: 'render-failed' }, webgl2: false }), { engine: 'cpu', reason: 'render-failed' });
});

test('GPU finish plan: masks and pictures over the size limit stay on the main processor', () => {
  assert.deepEqual(planGpuFinish(edit({ masks: [{ id: 'm', kind: 'gradient', edit: { exposure: 0.4 } }] as never }), 100, 100), { ok: false, reason: 'masks' });
  assert.deepEqual(planGpuFinish(edit({}), 4000, Math.ceil(GPU_MAX_PIXELS / 4000) + 1), { ok: false, reason: 'too-large' });
  assert.deepEqual(planGpuFinish(edit({}), 0, 10), { ok: false, reason: 'empty' });
  // A hidden (inactive) mask does nothing on the CPU either, so it does not block the graphics processor.
  assert.equal(planGpuFinish(edit({ masks: [{ id: 'm', kind: 'gradient', hidden: true, edit: { exposure: 0.4 } }] as never }), 100, 100).ok, true);
});

test('GPU finish plan: capture sharpening is not ported, so the CPU runs dehaze and capture first', () => {
  const planned = planGpuFinish(edit({ dehaze: 0.5, deblur: 0.5, exposure: 0.2 }), 200, 100);
  assert.ok(planned.ok);
  if (!planned.ok) return;
  assert.equal(planned.plan.cpuBefore, true);
  assert.equal(planned.plan.dehaze, null, 'dehaze already ran on the CPU');
  assert.ok(planned.plan.tone);
  assert.equal(planned.plan.onMainProcessor.length, 1);
});

test('GPU finish plan: a neutral recipe runs no passes; dehaze uses the stage’s own long edge', () => {
  const neutral = planGpuFinish(edit({}), 300, 200);
  assert.ok(neutral.ok && !neutral.plan.tone && !neutral.plan.detail && !neutral.plan.finishing && !neutral.plan.dehaze);
  const hazy = planGpuFinish(edit({ dehaze: 0.4 }), 2560, 1707, 8256);
  assert.ok(hazy.ok);
  if (!hazy.ok) return;
  assert.equal(hazy.plan.dehaze?.boxRadius, Math.max(1, Math.round((0.008 * 2560) / Math.sqrt(3))));
});

test('GPU finish plan: tone constants are editParams’, laid out where the shader reads them', () => {
  const recipe = SELF_TEST_EDIT;
  const planned = planGpuFinish(recipe, 96, 64);
  assert.ok(planned.ok);
  if (!planned.ok || !planned.plan.tone) return assert.fail('tone expected');
  const p = editParams(recipe);
  const tone = planned.plan.tone;
  assert.deepEqual([...tone.subarray(TONE.gain, TONE.gain + 3)], [...Float32Array.from(p.channelGain)]);
  assert.equal(tone[TONE.contrast], Math.fround(p.contrast));
  assert.equal(tone[TONE.useShoulder], 1);
  assert.equal(tone[TONE.knee], Math.fround(p.shoulder!.knee));
  assert.deepEqual([...tone.subarray(TONE.calib, TONE.calib + 9)], [...p.calibration!]);
  assert.deepEqual([...tone.subarray(TONE.mixer, TONE.mixer + 24)], [...p.mixer!]);
  assert.deepEqual([...tone.subarray(TONE.grade, TONE.grade + 10)], [...p.grade!]);
  assert.equal(tone[TONE.curveMode], 1);
  assert.deepEqual([...planned.plan.curves.subarray(0, CURVE_LUT_SIZE)], [...p.curve!]);
  const d = detailParams(recipe, 96);
  assert.deepEqual(planned.plan.detail, { sharpen: d.sharpen, texture: d.texture, clarity: d.clarity, radii: [d.sharpenRadius, d.textureRadius, d.clarityRadius] });
});

test('GPU finish plan: grain cells are worked out in f64, as finishPixel does', () => {
  const planned = planGpuFinish(edit({ grain: { amount: 0.5, size: 0.3, roughness: 0.6 }, vignette: { amount: -0.4, size: 0.5, blur: 0.5 } }), 300, 200);
  assert.ok(planned.ok && planned.plan.finishing);
  if (!planned.ok || !planned.plan.finishing) return;
  const fin = planned.plan.finishing;
  const f = finishingPlan(edit({ grain: { amount: 0.5, size: 0.3, roughness: 0.6 } }), 300, 200, { aspect: 200 / 300, view: { x: 0, y: 0, w: 1, h: 1 } }, 300);
  for (const x of [0, 17, 299]) {
    const g = (x + 0.5) * f.fdx * f.longW * f.grain!.cells;
    assert.equal(fin.columns[x * 4], Math.floor(g));
    assert.ok(Math.abs(fin.columns[x * 4 + 1] - (g - Math.floor(g))) < 1e-6);
    // The table's cell and fraction give the same noise as grainNoise on the f64 position.
    const y = 5, gy = (y + 0.5) * f.fdy * f.longH * f.grain!.cells;
    const fromTable = grainNoise(fin.columns[x * 4] + fin.columns[x * 4 + 1], fin.rows[y * 4] + fin.rows[y * 4 + 1]);
    assert.ok(Math.abs(fromTable - grainNoise(g, gy)) < 1e-5);
  }
  assert.equal(fin.params[FINISH.useGrain], 1);
  assert.equal(fin.params[FINISH.useSoft], 1);
  assert.ok(fin.blurRadius >= 1);
});

test('GPU tables hold the CPU’s own values: encodeLinear on its grid, sRGB decode of every 16-bit sample', () => {
  const t = staticTables();
  for (const i of [0, 1, 200, 32768, 65535, 65536]) assert.equal(t[TABLE.encodeFine + i], Math.fround(encodeLinear(i / 65536)));
  for (const i of [0, 1000, 65535]) {
    const v = i / 65535;
    assert.equal(t[TABLE.toLinear + i], Math.fround(v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  }
});

test('S1b: the block-sum shader’s ranges give airlight() exactly (integer sums, same choice)', () => {
  for (const [w, h] of [[96, 64], [641, 427], [300, 1000]] as const) {
    const picture = fixturePicture(w, h, 5);
    const { bw, bh } = airlightGrid(w, h);
    const sums = new Float64Array(bw * bh * 3), counts = new Uint32Array(bw * bh);
    // finishShaders BLOCK_SUMS: block (bx, by) covers x in [ceil(bx*w/bw), ceil((bx+1)*w/bw)), the same for y.
    for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
      const b = by * bw + bx;
      for (let y = Math.ceil((by * h) / bh); y < Math.ceil(((by + 1) * h) / bh); y += 1) {
        for (let x = Math.ceil((bx * w) / bw); x < Math.ceil(((bx + 1) * w) / bw); x += 1) {
          const i = (y * w + x) * 3;
          sums[b * 3] += picture.data[i]; sums[b * 3 + 1] += picture.data[i + 1]; sums[b * 3 + 2] += picture.data[i + 2]; counts[b] += 1;
        }
      }
    }
    assert.deepEqual(airlightFromBlocks(sums, counts, bw, bh, 65535), airlight(picture.data, w, h, 3, 65535), `${w}x${h}`);
  }
});

test('tiles cover the picture once, each at most the tile edge', () => {
  const tiles = tilesFor(5000, 3000, 2048);
  assert.equal(tiles.length, 3 * 2);
  assert.equal(tiles.reduce((sum, t) => sum + t.w * t.h, 0), 5000 * 3000);
  assert.ok(tiles.every((t) => t.w <= 2048 && t.h <= 2048));
});

test('the fallback ladder: Off is always the CPU; WebGPU only with the flag and a passed self-test; then WebGL2', () => {
  const webgpu = { status: 'passed' as const };
  assert.deepEqual(chooseFinishEngine({ graphics: 'off', flagOn: true, webgpu, webgl2: true }), { engine: 'cpu', reason: 'graphics-off' });
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: true, webgpu, webgl2: true }), { engine: 'webgpu', reason: 'self-test-passed' });
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: false, webgpu, webgl2: true }), { engine: 'webgl2', reason: 'flag-off' });
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: false, webgpu, webgl2: false }), { engine: 'cpu', reason: 'no-webgl2' });
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: true, webgpu: { status: 'failed', reason: 'self-test-failed' }, webgl2: true }), { engine: 'webgl2', reason: 'self-test-failed' });
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: true, webgpu: { status: 'lost' }, webgl2: false }), { engine: 'cpu', reason: 'lost' });
  assert.deepEqual(chooseFinishEngine({ graphics: 'auto', flagOn: true, webgpu: { status: 'unavailable', reason: 'no-webgpu' }, webgl2: true }), { engine: 'webgl2', reason: 'no-webgpu' });
});

test('the gpu-finish flag is on unless this device says 0', () => {
  assert.equal(gpuFinishFlagOn(null), true);
  assert.equal(gpuFinishFlagOn({ getItem: () => null }), true);
  assert.equal(gpuFinishFlagOn({ getItem: (key) => (key === GPU_FINISH_FLAG_KEY ? '1' : null) }), true);
  assert.equal(gpuFinishFlagOn({ getItem: (key) => (key === GPU_FINISH_FLAG_KEY ? '0' : null) }), false);
  assert.equal(gpuFinishFlagOn({ getItem: () => { throw new Error('blocked'); } }), true);
});

test('self-test fixture and comparison are deterministic; the CPU reference changes the fixture', () => {
  const a = fixturePicture(), b = fixturePicture();
  assert.deepEqual(compareRgb16(a, b), { max: 0, mean: 0, max8: 0, over: 0, over2: 0 });
  assert.ok(compareRgb16(a, cpuFinish(a, SELF_TEST_EDIT)).max > 1000);
  assert.ok(PARITY_EDITS.some((p) => p.name === 'everything'));
});

test('the WGSL keeps the CPU’s rounding (floor(x + 0.5)) and never uses round(), which rounds halves to even', () => {
  for (const [name, code] of Object.entries(shaders)) assert.equal(/\bround\(/.test(code), false, name);
});

test('a .cube LUT keeps the finish on the main processor, so the screen matches export', () => {
  assert.deepEqual(planGpuFinish(edit({ lut: { id: 'lut-x', name: 'X', amount: 1 } } as never), 100, 100), { ok: false, reason: 'lut' });
});
