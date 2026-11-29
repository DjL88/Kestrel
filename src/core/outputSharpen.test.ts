import test from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN_SHARPEN, sharpenForScreen, validOutputSharpen } from './outputSharpen';

/** A grey picture with a soft vertical edge three pixels wide in the middle, dark on the left. */
function softEdge(width: number, height: number, low = 60, high = 190): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const mid = Math.floor(width / 2);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const t = Math.min(1, Math.max(0, (x - (mid - 2)) / 3));
    const value = Math.round(low + (high - low) * (t * t * (3 - 2 * t)));
    const j = (y * width + x) * 4;
    pixels[j] = value; pixels[j + 1] = value; pixels[j + 2] = value; pixels[j + 3] = 255;
  }
  return pixels;
}

const steepest = (pixels: Uint8ClampedArray, width: number, row: number) => {
  let most = 0;
  for (let x = 0; x + 1 < width; x += 1) most = Math.max(most, Math.abs(pixels[(row * width + x + 1) * 4] - pixels[(row * width + x) * 4]));
  return most;
};

test('amount 0 or an invalid amount leaves the picture exactly as it was', () => {
  const source = softEdge(32, 8);
  for (const amount of [0, -1, 2, Number.NaN]) {
    const pixels = new Uint8ClampedArray(source);
    sharpenForScreen(pixels, 32, 8, 4, 255, amount);
    assert.deepEqual(pixels, source);
  }
  assert.equal(validOutputSharpen(SCREEN_SHARPEN), true);
  assert.equal(validOutputSharpen('0.5'), false);
});

test('a flat area is untouched, so a smooth sky stays smooth', () => {
  const pixels = new Uint8ClampedArray(24 * 24 * 4).fill(128);
  const before = new Uint8ClampedArray(pixels);
  sharpenForScreen(pixels, 24, 24, 4, 255, 1);
  assert.deepEqual(pixels, before);
});

test('a soft edge gets steeper and never passes its neighbours by more than a small share (no halo)', () => {
  const width = 32, height = 8;
  const source = softEdge(width, height);
  const pixels = new Uint8ClampedArray(source);
  sharpenForScreen(pixels, width, height, 4, 255, SCREEN_SHARPEN);
  assert.ok(steepest(pixels, width, 4) > steepest(source, width, 4), 'the edge is steeper');
  // The edge runs from 60 to 190: a halo would show as values well outside that range beside it.
  const allowed = (190 - 60) * 0.12 + 1;
  for (let x = 0; x < width; x += 1) {
    const value = pixels[(4 * width + x) * 4];
    assert.ok(value >= 60 - allowed && value <= 190 + allowed, `column ${x} is ${value}`);
  }
  // Alpha is never touched.
  for (let i = 3; i < pixels.length; i += 4) assert.equal(pixels[i], 255);
});

test('grain as small as noise is not amplified', () => {
  const width = 48, height = 48;
  const pixels = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const next = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < width * height; i += 1) {
    const value = 120 + Math.round((next() - 0.5) * 2); // one level either way
    pixels[i * 4] = value; pixels[i * 4 + 1] = value; pixels[i * 4 + 2] = value; pixels[i * 4 + 3] = 255;
  }
  const spread = (data: Uint8ClampedArray) => {
    let sum = 0, squares = 0;
    for (let i = 0; i < width * height; i += 1) { sum += data[i * 4]; squares += data[i * 4] ** 2; }
    const mean = sum / (width * height);
    return Math.sqrt(squares / (width * height) - mean * mean);
  };
  const before = spread(pixels);
  sharpenForScreen(pixels, width, height, 4, 255, 1);
  assert.ok(spread(pixels) <= before * 1.15, `spread went from ${before.toFixed(3)} to ${spread(pixels).toFixed(3)}`);
});

test('only the given area changes, so a border round the picture is kept exactly', () => {
  const width = 40, height = 12;
  const source = softEdge(width, height);
  const pixels = new Uint8ClampedArray(source);
  const area = { x: 12, y: 2, width: 16, height: 8 };
  sharpenForScreen(pixels, width, height, 4, 255, 1, area);
  let changedInside = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const inside = x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;
    const same = pixels[(y * width + x) * 4] === source[(y * width + x) * 4];
    if (!inside) assert.ok(same, `outside pixel ${x},${y} changed`);
    else if (!same) changedInside += 1;
  }
  assert.ok(changedInside > 0);
});

test('16-bit pictures sharpen the same way as 8-bit ones, and the result is repeatable', () => {
  const width = 32, height = 8;
  const eight = softEdge(width, height);
  const sixteen = new Uint16Array(width * height * 3);
  for (let i = 0; i < width * height; i += 1) for (let c = 0; c < 3; c += 1) sixteen[i * 3 + c] = eight[i * 4 + c] * 257;
  const again = new Uint16Array(sixteen);
  sharpenForScreen(eight, width, height, 4, 255, SCREEN_SHARPEN);
  sharpenForScreen(sixteen, width, height, 3, 65535, SCREEN_SHARPEN);
  sharpenForScreen(again, width, height, 3, 65535, SCREEN_SHARPEN);
  assert.deepEqual(sixteen, again);
  for (let i = 0; i < width * height; i += 1) assert.ok(Math.abs(sixteen[i * 3] / 257 - eight[i * 4]) <= 1, `pixel ${i}`);
});

test('sharpening makes no new clipped values: near-white stays below white, white and black stay exactly as they were', () => {
  // A soft edge from deep shadow to just under white, plus a patch already at white and one already at black.
  const width = 32, height = 8;
  const source = softEdge(width, height, 2, 253);
  for (let y = 0; y < 2; y += 1) for (let x = 24; x < 28; x += 1) { const j = (y * width + x) * 4; source[j] = 255; source[j + 1] = 255; source[j + 2] = 255; }
  for (let y = 6; y < 8; y += 1) for (let x = 2; x < 6; x += 1) { const j = (y * width + x) * 4; source[j] = 0; source[j + 1] = 0; source[j + 2] = 0; }
  const pixels = new Uint8ClampedArray(source);
  sharpenForScreen(pixels, width, height, 4, 255, 1);
  let changed = 0;
  for (let i = 0; i < width * height; i += 1) for (let c = 0; c < 3; c += 1) {
    const before = source[i * 4 + c], after = pixels[i * 4 + c];
    if (before !== after) changed += 1;
    if (before === 255 || before === 0) assert.equal(after, before, `clipped value at ${i} moved`);
    else assert.ok(after > 0 && after < 255, `pixel ${i} went from ${before} to ${after}`);
  }
  assert.ok(changed > 0, 'the edge was still sharpened');
});
