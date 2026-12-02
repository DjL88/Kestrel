import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyMasks, fullContext } from './masks';
import { createTonalMask, maskIsActive, validMasks, type Mask } from './maskTypes';
import { applyToneMasksRgb16, encodeTiff16, finishTileSafe, master16Blocker } from './master16';
import { motionBlurKernel, motionBlurPixel } from './motionBlur';
import { DEFAULT_EDIT } from './photoEdits';

const size = 120, mid = size / 2;
const whole: Mask = { kind: 'brush', id: 'blur', invert: true, feather: 0.3, strokes: [], edit: {}, motionBlur: { amount: 100, angle: 0 } };
function fixture(red = false) {
  return Uint8ClampedArray.from({ length: size * size * 4 }, (_, i) => {
    const p = Math.floor(i / 4), c = i % 4;
    if (c === 3) return 255;
    const x = p % size, y = Math.floor(p / size);
    return x === mid && y === mid ? 255 : red && x < mid && c === 0 ? 255 : 0;
  });
}
const point = (x: number, y: number, c = 0) => (y * size + x) * 4 + c;
const rgb = (rgba: Uint8ClampedArray) => Uint16Array.from([...rgba].filter((_, i) => i % 4 !== 3), v => v * 257);

test('motion blur changes only the direction chosen and uses linear light, not a 50% display mix', () => {
  const source = fixture();
  const horizontal = new Uint8ClampedArray(source);
  const vertical = new Uint8ClampedArray(source);
  applyMasks(horizontal, size, size, [whole], fullContext(size, size));
  applyMasks(vertical, size, size, [{ ...whole, motionBlur: { angle: 90, amount: 100 } }], fullContext(size, size));
  assert.ok(horizontal[point(mid + 1, mid)] > 90);
  assert.equal(horizontal[point(mid, mid + 1)], 0);
  assert.ok(vertical[point(mid, mid + 1)] > 90);
  assert.equal(vertical[point(mid + 1, mid)], 0);
  assert.ok(horizontal[point(mid, mid)] > 128);
  assert.ok(horizontal[point(mid, mid)] < 255);
  assert.equal(horizontal[point(mid, mid, 3)], 255);
});

test('zero-coverage and transparent samples cannot smear foreground into a protected area', () => {
  const src = fixture(true);
  const dst = new Uint8ClampedArray(src);
  const strokeEdge: Mask = { ...whole, kind: 'linear', invert: true, feather: 0, x1: 0.491, x2: 0.507, y1: 0.5, y2: 0.5 };
  applyMasks(dst, size, size, [strokeEdge], fullContext(size, size));
  assert.equal(dst[point(mid - 1, mid)], src[point(mid - 1, mid)]);
  assert.equal(dst[point(mid, mid)], dst[point(mid, mid, 1)], 'red outside the mask must not tint this sample');
  const sample = new Uint8ClampedArray(4);
  const weights = new Float32Array(size * size).fill(1);
  const blank = new Uint8ClampedArray(src);
  blank[point(mid - 1, mid, 3)] = 0;
  blank[point(mid - 2, mid, 3)] = 0;
  motionBlurPixel(blank, size, size, mid * size + mid, weights, motionBlurKernel(whole.motionBlur!, size).taps, sample);
  assert.equal(sample[0], sample[1], 'fully transparent red cannot leak');
});

test('16-bit and screen agree; tonal coverage uses original halo rows across narrow stripes', () => {
  const source = fixture();
  const screen = new Uint8ClampedArray(source);
  const vertical = { ...whole, motionBlur: { angle: 90, amount: 100 } };
  const tonal: Mask = { ...createTonalMask('range', 'tonal'), invert: true };
  const layers: Mask[] = [{ ...vertical, parts: [{ id: 'tonal', mode: 'intersect' }] }, tonal];
  applyMasks(screen, size, size, layers, fullContext(size, size));
  const all = rgb(source), stripes = rgb(source);
  applyToneMasksRgb16({ data: all, width: size, height: size }, layers, size * size);
  applyToneMasksRgb16({ data: stripes, width: size, height: size }, layers, size);
  assert.deepEqual(stripes, all);
  assert.ok(all.some(v => v > 0 && v < 65535 && v % 257 !== 0));
  for (let i = 0; i < all.length; i++) assert.ok(Math.abs(all[i] / 257 - screen[Math.floor(i / 3) * 4 + i % 3]) <= 1);
});

test('validation saves the effect, hides it when switched off, and refuses broken directions on export', () => {
  assert.ok(maskIsActive(whole));
  assert.ok(!maskIsActive({ ...whole, hidden: true }));
  assert.ok(validMasks(JSON.parse(JSON.stringify([whole]))));
  assert.equal(finishTileSafe({ ...DEFAULT_EDIT, masks: [whole] }), false);
  const broken = { ...whole, motionBlur: { amount: Infinity, angle: -1 } };
  assert.ok(!validMasks([broken]));
  assert.ok(master16Blocker({ ...DEFAULT_EDIT, masks: [broken] }, undefined));
});

test('the written TIFF contains the same protected blur pixels without dropping to 8 bits', async () => {
  const data = rgb(fixture());
  const image = { data, width: size, height: size };
  applyToneMasksRgb16(image, [whole]);
  const tiff = new DataView(await encodeTiff16(image).arrayBuffer());
  const ifd = tiff.getUint32(4, true);
  let offset = 0;
  for (let i = 0; i < tiff.getUint16(ifd, true); i++) {
    const at = ifd + 2 + i * 12;
    if (tiff.getUint16(at, true) === 273) offset = tiff.getUint32(at + 8, true);
  }
  assert.ok(offset > 0);
  const streak = (mid * size + mid + 1) * 3;
  assert.ok(data[streak] > 0 && data[streak] % 257 !== 0);
  for (let i = 0; i < data.length; i++) assert.equal(tiff.getUint16(offset + i * 2, true), data[i]);
});

test('the same mask can blur first and preserve the exact sampled hue in both renderers', () => {
  const source = fixture(true);
  const kept: Mask = { ...whole, colourPop: 'sampled', colourPopSample: 0, colourPopWidth: 8 };
  const gray: Mask = { ...kept, colourPopSample: 180 };
  const s = new Uint8ClampedArray(source), g = new Uint8ClampedArray(source);
  applyMasks(s, size, size, [kept], fullContext(size, size));
  applyMasks(g, size, size, [gray], fullContext(size, size));
  const x = mid - 1, y = mid;
  assert.ok(s[point(x, y)] > s[point(x, y, 1)]);
  assert.equal(g[point(x, y)], g[point(x, y, 1)]);
  const data = rgb(source);
  applyToneMasksRgb16({ data, width: size, height: size }, [gray], size);
  for (let i = 0; i < data.length; i++) assert.ok(Math.abs(data[i] / 257 - g[Math.floor(i / 3) * 4 + i % 3]) <= 1);
});
