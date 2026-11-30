import assert from 'node:assert/strict';
import test from 'node:test';
import { finishEdit, measureFinish } from './autoFinish';
import { applyPhotoEdit, type PhotoEdit } from './photoEdits';

const LIN = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
function lab(r: number, g: number, b: number): [number, number, number] {
  const R = LIN(r), G = LIN(g), B = LIN(b);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
const W = 120, H = 80;
/** A picture from a per-pixel colour function. */
function paint(colour: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const [r, g, b] = colour(x, y); const i = (y * W + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; }
  return px;
}
const rendered = (px: Uint8ClampedArray, edit: Partial<PhotoEdit>) => { const out = new Uint8ClampedArray(px); applyPhotoEdit(out, { exposure: 0, warmth: 0, colour: 0, ...edit }); return out; };

test('a white card with a blue-green cast is made close to neutral', () => {
  // Left half: a white card with a cool, green-leaning cast (as the CC0 Pentax DNG). Right half: a dark, varied scene.
  const px = paint((x, y) => x < W / 2 ? [205, 214, 220] : [(x * 7 + y * 3) % 90, (x * 5) % 70 + 10, (y * 9) % 80]);
  const result = finishEdit(px, W, H);
  assert.ok(result.castCorrected, JSON.stringify(result.measures.neutral));
  const out = rendered(px, result.edit);
  const [, a, b] = lab(out[0], out[1], out[2]);
  const [, a0, b0] = lab(px[0], px[1], px[2]);
  assert.ok(Math.hypot(a, b) < Math.hypot(a0, b0) / 2, `cast ${a0.toFixed(1)},${b0.toFixed(1)} -> ${a.toFixed(1)},${b.toFixed(1)}`);
  assert.ok(Math.abs(a) <= 1.5 && Math.abs(b) <= 1.5, `${a.toFixed(2)}, ${b.toFixed(2)}`);
});

test('warm light is cooled only a little (golden hour stays golden)', () => {
  const px = paint((x, y) => x < W / 2 ? [235, 205, 170] : [(x * 7 + y * 3) % 90, (x * 5) % 70 + 10, (y * 9) % 80]);
  const result = finishEdit(px, W, H);
  assert.ok((result.edit.warmth ?? 0) >= -0.3, `warmth ${result.edit.warmth}`);
});

test('a well-exposed, full-range, neutral frame is left alone', () => {
  // A smooth ramp from near black to near white in grey, with no cast: nothing to do.
  const px = paint((x) => { const v = Math.round(4 + (x / (W - 1)) * 246); return [v, v, v]; });
  const result = finishEdit(px, W, H);
  assert.deepEqual(result.edit, {}, JSON.stringify(result.measures));
});

test('a colourful scene with no neutral patch gets no colour correction', () => {
  const px = paint((x, y) => [(x * 13) % 200 + 40, (y * 17) % 200 + 40, ((x + y) * 7) % 120 + 20]);
  const result = finishEdit(px, W, H);
  assert.equal(result.castCorrected, false);
  assert.equal(result.edit.warmth, undefined);
  assert.equal(result.edit.tint, undefined);
});

test('a flat, foggy frame gets a black point, a white point and gentle contrast, within small limits', () => {
  const px = paint((x, y) => { const v = Math.round(70 + ((x + y) / (W + H - 2)) * 110); return [v, v - 2, v - 4]; });
  const result = finishEdit(px, W, H);
  assert.ok((result.edit.blacks ?? 0) < 0 && (result.edit.blacks ?? 0) >= -1, JSON.stringify(result.edit));
  assert.ok((result.edit.whites ?? 0) > 0 && (result.edit.whites ?? 0) <= 1);
  assert.ok((result.edit.contrast ?? 0) > 0 && (result.edit.contrast ?? 0) <= 0.3);
  // The spread grows.
  const out = rendered(px, result.edit);
  const before = measureFinish(px, W, H), after = measureFinish(out, W, H);
  assert.ok(after.p95 - after.p5 > before.p95 - before.p5);
});

test('a low-key frame never gets a white point or contrast; a blown sky is not pulled grey', () => {
  const dark = paint((x) => { const v = Math.round(20 + (x / (W - 1)) * 90); return [v, v, v]; });
  const low = finishEdit(dark, W, H, { lowKey: true });
  assert.equal(low.edit.whites, undefined);
  assert.equal(low.edit.contrast, undefined);
  // Top third blown (magenta-white as a RAW develop can leave it), the rest a varied scene.
  const sky = paint((x, y) => y < H / 3 ? [255, 250, 255] : [(x * 7) % 200 + 20, (y * 5) % 200 + 20, 60]);
  assert.equal(finishEdit(sky, W, H).edit.highlights, undefined);
});

// ---- mood: a frame dark on purpose keeps its brightness

/** A storm sky (smooth mid-dark grey over the top 55 %), dark textured trees below and a small lit bird in the sky. */
function stormScene(sky = 112, bird = 225): Uint8ClampedArray {
  return paint((x, y) => {
    if (Math.hypot(x - 60, y - 22) < 2.5) return [bird, bird - 5, bird - 15];
    if (y < H * 0.55) { const v = sky + Math.round(4 * Math.sin(x / 15)); return [v - 2, v, v + 4]; }
    const t = ((x * 7 + y * 13) % 9) * 6;
    return [20 + t / 2, 45 + t, 18 + t / 3];
  });
}

test('a storm sky over a lit subject reads as moody; the same frame with nothing lit in it does not', async () => {
  const { readMood } = await import('./autoFinish');
  const moody = readMood(stormScene(), W, H, null);
  assert.equal(moody.moody, true, JSON.stringify(moody));
  assert.equal(moody.cue, 'storm-sky');
  // Nothing brighter than the sky: an underexposed frame, to be lifted as usual.
  assert.equal(readMood(stormScene(112, 115), W, H, null).moody, false);
  // A bright overcast sky is not moody, nor is a black backdrop.
  assert.equal(readMood(stormScene(200, 250), W, H, null).moody, false);
  assert.equal(readMood(stormScene(30, 200), W, H, null).moody, false);
});

test('smooth dark-green foliage is not a storm sky; a minus EV with a dark sky is a moody cue', async () => {
  const { readMood } = await import('./autoFinish');
  const bokeh = paint((x, y) => y < H * 0.55 ? [70, 100, 60] : [(x * 7) % 90, (y * 5) % 90 + 20, 30]);
  assert.equal(readMood(bokeh, W, H, null).darkSky, 0);
  const halfSky = paint((x, y) => y < H * 0.25 ? [108, 112, 118] : [(x * 7) % 90, (y * 5) % 90 + 20, 30]);
  assert.equal(readMood(halfSky, W, H, null, 0).moody, false);
  assert.equal(readMood(halfSky, W, H, null, -1).cue, 'minus-ev');
});
