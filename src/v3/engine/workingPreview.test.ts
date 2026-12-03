import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeSrgb16, encodeSrgb16 } from '../../core/linearRgb16';
import { workingPreview } from './workingPreview';

test('fit previews preserve the light in fine highlights instead of averaging gamma-encoded samples', () => {
  // One white source column in each pair: an optically averaged pixel holds half the light, not code 32768.
  const image = { width: 5120, height: 2, data: new Uint16Array(5120 * 2 * 3) };
  for (let y = 0; y < 2; y++) for (let x = 0; x < 5120; x += 2) image.data.fill(65535, (y * 5120 + x) * 3, (y * 5120 + x + 1) * 3);
  const before = image.data.slice();
  const out = workingPreview(image, image, null);
  assert.deepEqual([out.width, out.height], [2560, 1]);
  const expected = encodeSrgb16(0.5);
  assert.ok(expected > 48000, 'half the measured light encodes brighter than half the display code');
  for (const value of out.data) assert.equal(value, expected);
  assert.ok(Math.abs(decodeSrgb16(out.data[0]) - 0.5) < 0.00002);
  assert.deepEqual(image.data, before, 'the sensor-derived input remains untouched');
});

test('same-size working previews preserve every 16-bit value and use independent storage', () => {
  const image = { width: 3, height: 2, data: Uint16Array.from([1, 257, 65534, 12345, 23456, 34567, 100, 200, 300, 0, 0, 0, 65535, 65535, 65535, 91, 92, 93]) };
  const out = workingPreview(image, image, null);
  assert.deepEqual(out.data, image.data);
  assert.notEqual(out.data, image.data);
  out.data[0] = 999;
  assert.equal(image.data[0], 1);
});

test('a 5K working copy has enough measured pixels, keeps neutral colours neutral, and never enlarges the source', () => {
  const image = { width: 5000, height: 4, data: new Uint16Array(5000 * 4 * 3).fill(23456) };
  const out = workingPreview(image, { width: 6000, height: 4000 }, { width: 5120, height: 2880 });
  assert.equal(out.width, 4320);
  for (const value of out.data) assert.equal(value, 23456);
  const small = { width: 200, height: 100, data: new Uint16Array(200 * 100 * 3).fill(1) };
  const kept = workingPreview(small, small, { width: 5120, height: 2880 });
  assert.deepEqual([kept.width, kept.height], [200, 100]);
});
