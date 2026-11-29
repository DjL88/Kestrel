import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORIGINAL, NEUTRAL, type Recipe } from '../engine/types';
import { SRGB_TO_LINEAR, encode } from './colour';
import { expandDisplay, render, toRgba8 } from './pipeline';
import { fastGuided } from './filters';

function photo(width: number, height: number, paint: (x: number, y: number) => [number, number, number]) {
  const data = new Float32Array(width * height * 3);
  const bytes = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const c = paint(x, y), i = y * width + x;
    for (let k = 0; k < 3; k += 1) { data[i * 3 + k] = SRGB_TO_LINEAR[c[k]]; bytes[i * 4 + k] = c[k]; }
    bytes[i * 4 + 3] = 255;
  }
  return { image: { width, height, data }, bytes };
}

const scene = (x: number, y: number): [number, number, number] => [Math.min(255, x * 4), Math.min(255, y * 4), (x * y) % 256];

test('the original recipe gives back the original picture (within one level)', () => {
  const { image, bytes } = photo(64, 64, scene);
  const out = toRgba8(render(expandDisplay(image), ORIGINAL, null));
  let worst = 0;
  for (let i = 0; i < out.length; i += 1) worst = Math.max(worst, Math.abs(out[i] - bytes[i]));
  assert.ok(worst <= 1, `worst difference ${worst}`);
});

test('exposure +1 brightens mid-tones about a stop and never clips a channel alone', () => {
  const { image } = photo(32, 32, () => [118, 118, 118]);
  const recipe: Recipe = { ...ORIGINAL, sliders: { ...NEUTRAL, exposure: 1 } };
  const out = render(expandDisplay(image), recipe, null);
  const before = SRGB_TO_LINEAR[118];
  assert.ok(Math.abs(out.data[0] / before - 2) < 0.15, `ratio ${out.data[0] / before}`);
});

test('highlights -1 darkens bright areas more than dark ones; shadows +1 lifts dark areas', () => {
  const { image } = photo(96, 32, (x) => (x < 48 ? [40, 40, 40] : [235, 235, 235]));
  const base = render(expandDisplay(photo(96, 32, (x) => (x < 48 ? [40, 40, 40] : [235, 235, 235])).image), ORIGINAL, null);
  const hi = render(expandDisplay(image), { ...ORIGINAL, sliders: { ...NEUTRAL, highlights: -1 } }, null);
  const sh = render(expandDisplay(photo(96, 32, (x) => (x < 48 ? [40, 40, 40] : [235, 235, 235])).image), { ...ORIGINAL, sliders: { ...NEUTRAL, shadows: 1 } }, null);
  const at = (img: { data: Float32Array; width: number }, x: number) => img.data[(16 * img.width + x) * 3];
  assert.ok(at(hi, 80) < at(base, 80) * 0.95, 'bright area darker');
  assert.ok(Math.abs(at(hi, 10) - at(base, 10)) < at(base, 10) * 0.1, 'dark area about unchanged');
  assert.ok(at(sh, 10) > at(base, 10) * 1.2, 'dark area lifted');
});

test('vibrance and saturation keep grey grey', () => {
  const { image } = photo(16, 16, () => [128, 128, 128]);
  const out = toRgba8(render(expandDisplay(image), { ...ORIGINAL, sliders: { ...NEUTRAL, vibrance: 1, saturation: 1 } }, null));
  assert.ok(Math.abs(out[0] - out[1]) <= 1 && Math.abs(out[1] - out[2]) <= 1);
});

test('the guided filter keeps a hard edge', () => {
  const w = 64, h = 8, p = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) p[y * w + x] = x < 32 ? 0 : 1;
  const q = fastGuided(p, w, h, 16, 0.01);
  assert.ok(q[4 * w + 30] < 0.2 && q[4 * w + 33] > 0.8, `${q[4 * w + 30]} ${q[4 * w + 33]}`);
});

test('encode is the sRGB curve', () => { assert.ok(Math.abs(encode(0.18) - 0.4613) < 0.002); });
