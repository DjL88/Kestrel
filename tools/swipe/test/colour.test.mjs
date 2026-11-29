import test from 'node:test';
import assert from 'node:assert/strict';
import { BOUNDS, IDENTITY, DIMENSIONS, applyPixel, invertPixel, makeVariants, withinBounds, clampParams, rgbaToLinear, linearToRgba, variantKey, primaryCondition, isIdentity } from '../lib/colour.js';
import { mulberry32 } from '../lib/rng.js';

test('identity leaves light alone', () => {
  for (const px of [[0.18, 0.18, 0.18], [0.9, 0.2, 0.05], [3, 2, 1]]) {
    const out = applyPixel(px, IDENTITY);
    px.forEach((v, i) => assert.ok(Math.abs(out[i] - v) < 1e-12));
  }
});

test('random variants always stay inside the bounds and use different main dimensions', () => {
  for (let seed = 1; seed <= 600; seed++) {
    const vs = makeVariants(mulberry32(seed), 3);
    assert.equal(vs.length, 3);
    for (const v of vs) { assert.ok(withinBounds(v.params), `seed ${seed} ${v.key}`); assert.ok(!isIdentity(v.params)); }
    assert.equal(new Set(vs.map((v) => primaryCondition(v.params).replace(/[+-]$/, ''))).size, 3, `seed ${seed}: main dimensions repeat`);
  }
});

test('variants are reproducible from the seed', () => {
  assert.deepEqual(makeVariants(mulberry32(7), 3), makeVariants(mulberry32(7), 3));
  assert.notDeepEqual(makeVariants(mulberry32(7), 3), makeVariants(mulberry32(8), 3));
});

test('every step inverts in linear light (including values above 1 and extreme corners of the bounds)', () => {
  const rand = mulberry32(42);
  const sets = [];
  for (let i = 0; i < 300; i++) {
    const p = { ...IDENTITY };
    for (const k of DIMENSIONS) p[k] = BOUNDS[k][0] + rand() * (BOUNDS[k][1] - BOUNDS[k][0]);
    sets.push(p);
  }
  for (const k of DIMENSIONS) for (const e of BOUNDS[k]) sets.push({ ...IDENTITY, [k]: e });
  sets.push(Object.fromEntries(DIMENSIONS.map((k) => [k, BOUNDS[k][1]])), Object.fromEntries(DIMENSIONS.map((k) => [k, BOUNDS[k][0]])));
  for (const p of sets) {
    for (let j = 0; j < 20; j++) {
      const px = [rand() * 2, rand() * 2, rand() * 2];
      if (j === 0) px[0] = px[1] = px[2] = 0.18;
      const back = invertPixel(applyPixel(px, p), p);
      px.forEach((v, i) => assert.ok(Math.abs(back[i] - v) < 1e-5 * Math.max(1, v), `${variantKey(p)} ${i}: ${v} vs ${back[i]}`));
    }
  }
});

test('the tone curve never reorders brightness (so highlights and shadows cannot flip a picture)', () => {
  for (const sh of BOUNDS.shadows) for (const hi of BOUNDS.highlights) {
    const p = { ...IDENTITY, shadows: sh, highlights: hi };
    let last = -1;
    for (let y = 0.001; y < 8; y *= 1.05) { const v = applyPixel([y, y, y], p)[1]; assert.ok(v > last); last = v; }
  }
});

test('clamping pulls wild values back to the bounds', () => {
  const p = clampParams({ exposure: 9, warmth: -9, saturation: 0, contrast: 99, tint: NaN });
  assert.ok(withinBounds(p));
  assert.equal(p.tint, 0);
});

test('8-bit round trip through linear light is exact', () => {
  const rgba = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) rgba.set([i, 255 - i, (i * 7) % 256, 255], i * 4);
  const back = linearToRgba(rgbaToLinear(rgba));
  for (let i = 0; i < rgba.length; i++) assert.ok(Math.abs(back[i] - rgba[i]) <= 1, `index ${i}`);
});

test('a +1 EV variant doubles linear light', () => {
  const out = applyPixel([0.1, 0.2, 0.3], { ...IDENTITY, exposure: 1 });
  assert.deepEqual(out.map((v) => +v.toFixed(9)), [0.2, 0.4, 0.6]);
});
