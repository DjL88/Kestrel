import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearPlainBackground } from './markBackground';

/** A w × h picture on a white ground with a dark ring (and white inside the ring, which must stay). */
function ringLogo(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 4;
    const r = Math.hypot(x - w / 2, y - h / 2);
    const ink = r > w * 0.2 && r < w * 0.3;
    data[i] = data[i + 1] = data[i + 2] = ink ? 20 : 250;
    data[i + 3] = 255;
  }
  return data;
}

test('a white ground connected to the edges is cleared; white inside the logo stays', () => {
  const w = 40, h = 40;
  const data = ringLogo(w, h);
  const result = clearPlainBackground(data, w, h);
  assert.ok(result.cleared > 0.4, `cleared ${result.cleared}`);
  assert.deepEqual(result.ground, [250, 250, 250]);
  assert.equal(data[3], 0, 'corner cleared');
  const centre = ((h / 2) * w + w / 2) * 4;
  assert.equal(data[centre + 3], 255, 'white inside the ring kept');
  const ink = ((h / 2) * w + Math.round(w / 2 + w * 0.25)) * 4;
  assert.equal(data[ink + 3], 255, 'the ink kept');
});

test('corners that disagree: nothing is changed and nothing is claimed', () => {
  const w = 8, h = 8;
  const data = ringLogo(w, h);
  data[0] = 0; data[1] = 200; data[2] = 0; // one green corner
  const before = data.slice();
  const result = clearPlainBackground(data, w, h);
  assert.equal(result.cleared, 0);
  assert.equal(result.ground, null);
  assert.deepEqual(data, before);
});

test('already see-through, or bad sizes: nothing to do', () => {
  assert.equal(clearPlainBackground(new Uint8ClampedArray(16), 2, 2).cleared, 0);
  assert.equal(clearPlainBackground(new Uint8ClampedArray(4), 2, 2).cleared, 0);
  assert.equal(clearPlainBackground(new Uint8ClampedArray(0), 0, 0).cleared, 0);
});
