import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LARGE_SHARE, OBJECT_SHARE_CAP, fillHoles, growKey, holeLimit, growSimilar, prepareSimilarImage, seedTolerance, selectSimilar, softEdge, type GrownArea,
} from './similarArea';
import { samMaskDetail, samMaskToGrid } from './tapSelectMask';

/** A seeded pseudo-random source, so every scene is the same on every run. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

type Rgb = [number, number, number];
interface Scene { w: number; h: number; rgba: Uint8ClampedArray; truth: Uint8Array }

/** A picture painted pixel by pixel; `paint` returns the colour and whether the pixel is the thing being selected. */
function scene(w: number, h: number, paint: (x: number, y: number) => { rgb: Rgb; inside: boolean }, noise = 0, seed = 1): Scene {
  const next = random(seed);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const truth = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const { rgb, inside } = paint(x, y);
    const i = y * w + x;
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = rgb[c] + (next() - 0.5) * 2 * noise;
    rgba[i * 4 + 3] = 255;
    truth[i] = inside ? 1 : 0;
  }
  return { w, h, rgba, truth };
}

const inDisc = (x: number, y: number, cx: number, cy: number, r: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

function score(selected: Uint8Array, truth: Uint8Array) {
  let both = 0, either = 0, outside = 0, truthArea = 0;
  for (let i = 0; i < truth.length; i++) {
    if (selected[i] && truth[i]) both++;
    if (selected[i] || truth[i]) either++;
    if (selected[i] && !truth[i]) outside++;
    truthArea += truth[i];
  }
  return { iou: both / either, leak: outside / truthArea };
}

const run = (s: Scene, taps: Parameters<typeof selectSimilar>[1]) => selectSimilar(prepareSimilarImage(s.w, s.h, s.rgba), taps);

// A pale bird-like disc on textured green foliage: distinct colour, a noisy background.
const distinct = scene(240, 160, (x, y) => inDisc(x, y, 90, 80, 38)
  ? { rgb: [236, 230, 214], inside: true }
  : { rgb: [70 + 20 * Math.sin(x * 0.7), 110 + 18 * Math.cos(y * 0.9), 60], inside: false }, 6);

test('a tap on a subject of distinct colour selects it closely, with almost no leak', () => {
  const result = run(distinct, [{ x: 90 / 240, y: 80 / 160, add: true }]);
  assert.equal(result.refused, null);
  const { iou, leak } = score(result.mask.data, distinct.truth);
  assert.ok(iou >= 0.9, `IoU ${iou.toFixed(3)}`);
  assert.ok(leak <= 0.05, `leak ${leak.toFixed(3)}`);
});

test('every field tap to select reads is filled: size, data, score, coverage and a soft edge', () => {
  const { mask, share } = run(distinct, [{ x: 0.375, y: 0.5, add: true }]);
  assert.equal(mask.w, 240); assert.equal(mask.h, 160);
  assert.equal(mask.data.length, 240 * 160);
  assert.equal(mask.score, 0, 'no model, so no predicted quality');
  assert.ok(mask.soft && mask.soft.length === 240 * 160);
  let count = 0; for (const v of mask.data) count += v;
  assert.equal(mask.coverage, count / (240 * 160));
  assert.equal(share, mask.coverage);
  // The soft edge sits between the inside and the outside, so the stored grid is not a hard stair-step.
  const soft = mask.soft!;
  assert.ok(soft.some((v) => v > 0 && v < 255));
  // It goes straight into the stored mask kinds unchanged.
  const grid = samMaskToGrid(mask);
  assert.equal(grid.w, 240); assert.equal(grid.h, 160);
  const detail = samMaskDetail(mask);
  assert.ok(detail && detail.region.x > 0.15 && detail.region.x + detail.region.w < 0.65);
});

// A dusk sky gradient with a dark bird in it, and a strip of ground along the bottom.
const sky = scene(300, 200, (x, y) => {
  if (y >= 170) return { rgb: [52, 44, 30], inside: false };
  if (inDisc(x, y, 200, 70, 18)) return { rgb: [30, 28, 26], inside: false };
  const t = y / 170;
  return { rgb: [44 + 40 * t, 62 + 50 * t, 80 + 20 * t], inside: true };
}, 3);

test('a sky tap in the default mode refuses to spread over most of the photo; Sky or background takes the sky only', () => {
  const plain = run(sky, [{ x: 0.2, y: 0.3, add: true }]);
  // The default either stops early on the gradient or refuses: it never quietly takes most of the photo.
  assert.ok(plain.refused === 'spreads' || plain.share <= OBJECT_SHARE_CAP, `share ${plain.share}`);
  const background = run(sky, [{ x: 0.2, y: 0.3, add: true, scope: 'background' }]);
  assert.equal(background.refused, null);
  const { iou } = score(background.mask.data, sky.truth);
  assert.ok(iou >= 0.9, `sky IoU ${iou.toFixed(3)}`);
  // The bird inside the sky is an enclosed area, and it stays out: background fills only specks.
  assert.equal(background.mask.data[70 * 300 + 200], 0);
  // Ground stays out too.
  assert.equal(background.mask.data[185 * 300 + 150], 0);
  assert.ok(background.share > LARGE_SHARE, 'large enough to be reported in plain words');
});

test('a similar-coloured background that would swallow most of the photo is refused, never half-applied', () => {
  // Subject only 4 ΔE or so from its surroundings and no edge between them: the grow leaks everywhere.
  const flat = scene(200, 150, (x, y) => inDisc(x, y, 100, 75, 30) ? { rgb: [120, 120, 118], inside: true } : { rgb: [124, 122, 120], inside: false }, 1);
  const result = run(flat, [{ x: 0.5, y: 0.5, add: true }]);
  assert.equal(result.refused, 'spreads');
  assert.equal(result.share, 0);
  assert.equal(result.mask.coverage, 0);
});

test('a sharp edge stops the grow even when the colours are only moderately different', () => {
  const moderate = scene(200, 150, (x, y) => x < 80 ? { rgb: [150, 110, 80], inside: true } : { rgb: [120, 120, 120], inside: false }, 2);
  const result = run(moderate, [{ x: 0.2, y: 0.5, add: true }]);
  const { iou, leak } = score(result.mask.data, moderate.truth);
  assert.ok(iou >= 0.95 && leak <= 0.02, `IoU ${iou.toFixed(3)} leak ${leak.toFixed(3)}`);
});

// Two pale discs on a dark ground.
const two = scene(240, 160, (x, y) => ({ rgb: inDisc(x, y, 60, 80, 30) || inDisc(x, y, 170, 80, 30) ? [230, 225, 215] : [40, 50, 60], inside: inDisc(x, y, 60, 80, 30) }), 4);

test('all of an area\'s taps are read together: adds join, a removing tap takes its own grow away', () => {
  const left = { x: 60 / 240, y: 0.5, add: true }, right = { x: 170 / 240, y: 0.5, add: true };
  const both = run(two, [left, right]);
  assert.equal(both.mask.data[80 * 240 + 60], 1);
  assert.equal(both.mask.data[80 * 240 + 170], 1);
  const less = run(two, [left, right, { ...right, add: false }]);
  assert.equal(less.mask.data[80 * 240 + 60], 1);
  assert.equal(less.mask.data[80 * 240 + 170], 0);
  const { iou } = score(less.mask.data, two.truth);
  assert.ok(iou >= 0.9, `IoU ${iou.toFixed(3)}`);
  // Removing everything leaves nothing: coverage 0, which tap to select reads as "nothing selected".
  assert.equal(run(two, [left, { ...left, add: false }]).mask.coverage, 0);
  // Only removing taps select nothing.
  assert.equal(run(two, [{ ...left, add: false }]).mask.coverage, 0);
});

test('grows are kept by tap, so a later tap does not grow the earlier ones again', () => {
  const image = prepareSimilarImage(two.w, two.h, two.rgba);
  const cache = new Map<string, GrownArea>();
  const left = { x: 0.25, y: 0.5, add: true };
  selectSimilar(image, [left], cache);
  const first = cache.get(growKey(left));
  selectSimilar(image, [left, { x: 0.7, y: 0.5, add: true }], cache);
  assert.equal(cache.get(growKey(left)), first);
  assert.equal(cache.size, 2);
  assert.notEqual(growKey({ ...left, scope: 'background' }), growKey(left));
});

test('a small darker spot inside a body (an eye) is filled; a large enclosed area (a bird inside grass) is not', () => {
  const eye = scene(200, 150, (x, y) => {
    if (inDisc(x, y, 100, 75, 40)) return { rgb: inDisc(x, y, 110, 65, 4) ? [20, 20, 20] : [220, 200, 170], inside: true };
    return { rgb: [40, 60, 90], inside: false };
  }, 2);
  const filled = run(eye, [{ x: 0.5, y: 0.5, add: true }]);
  assert.equal(filled.mask.data[65 * 200 + 110], 1, 'the eye is part of the body');

  const grass = scene(200, 150, (x, y) => {
    if (inDisc(x, y, 100, 75, 22)) return { rgb: [200, 120, 60], inside: false };
    if (inDisc(x, y, 100, 75, 60)) return { rgb: [80, 130, 50], inside: true };
    return { rgb: [140, 160, 200], inside: false };
  }, 2);
  const patch = run(grass, [{ x: 100 / 200, y: 25 / 150, add: true }]);
  assert.equal(patch.mask.data[75 * 200 + 100], 0, 'the bird inside the grass is not taken with it');
  assert.ok(score(patch.mask.data, grass.truth).iou >= 0.9);
});

test('a small subject the patch surrounds stays out (a bird a few per cent of the grass)', () => {
  // The grass fills the left half; the bird is a brown disc well inside it.
  for (const r of [25, 12]) {
    const field = scene(400, 300, (x, y) => {
      if (x >= 200) return { rgb: [150, 170, 210], inside: false };
      if (inDisc(x, y, 100, 150, r)) return { rgb: [120, 80, 50], inside: false };
      return { rgb: [70, 140, 60], inside: true };
    }, 3, r);
    const result = run(field, [{ x: 30 / 400, y: 40 / 300, add: true }]);
    assert.equal(result.refused, null);
    assert.equal(result.mask.data[150 * 400 + 100], 0, `the bird of radius ${r} stays out`);
    assert.ok(score(result.mask.data, field.truth).iou >= 0.9);
  }
  // The limit is bounded by the photo as well as by the area, and 'background' fills only specks.
  assert.equal(holeLimit(120000, 60000, false), 360);
  assert.equal(holeLimit(120000, 1000, false), 150);
  assert.equal(holeLimit(120000, 60000, true), 60);
});

test('fillHoles fills only enclosed holes up to the size given', () => {
  const w = 10, h = 10;
  const region = new Uint8Array(w * h);
  for (let y = 1; y < 9; y++) for (let x = 1; x < 9; x++) region[y * w + x] = 1;
  region[4 * w + 4] = 0; region[4 * w + 5] = 0; // a two-pixel hole
  for (let y = 0; y < h; y++) region[y * w + 1] = 1;
  assert.equal(fillHoles(region.slice(), w, h, 1), 0, 'too big to fill');
  const copy = region.slice();
  assert.equal(fillHoles(copy, w, h, 2), 2);
  assert.equal(copy[4 * w + 4], 1);
  assert.equal(copy[0], 0, 'the area outside, touching the edge, is never a hole');
});

test('tolerance follows the tapped spot\'s own texture, within fixed bounds', () => {
  assert.equal(seedTolerance(0), 8);
  assert.equal(seedTolerance(4), 14);
  assert.equal(seedTolerance(100), 25);
});

test('taps outside the photo are held to its edge, and nothing is grown from an invalid picture', () => {
  const image = prepareSimilarImage(two.w, two.h, two.rgba);
  assert.doesNotThrow(() => growSimilar(image, { x: -1, y: 2 }));
  assert.doesNotThrow(() => growSimilar(image, { x: Number.NaN, y: 0.5 }));
  assert.throws(() => prepareSimilarImage(4, 4, new Uint8Array(10)), RangeError);
});

test('a tap answers well inside a second at the working size (768 × 512)', () => {
  const big = scene(768, 512, (x, y) => ({ rgb: inDisc(x, y, 300, 250, 160) ? [230, 225, 215] : [40 + (x % 7), 50, 60 + (y % 5)], inside: false }), 4);
  const started = performance.now();
  const image = prepareSimilarImage(big.w, big.h, big.rgba);
  const prepared = performance.now();
  const result = selectSimilar(image, [{ x: 300 / 768, y: 250 / 512, add: true }]);
  const done = performance.now();
  assert.ok(result.share > 0.15);
  // Generous bounds for a shared test machine; the measured figures are printed for the record.
  assert.ok(done - started < 2000, `prepare ${(prepared - started).toFixed(0)} ms, tap ${(done - prepared).toFixed(0)} ms`);
  console.log(`similarArea timing: prepare ${(prepared - started).toFixed(0)} ms, one tap ${(done - prepared).toFixed(0)} ms at 768 × 512`);
});

test('the soft edge follows the photo\'s own edge in the unsure band only, and never leaves 0 to 255', () => {
  // A disc with an anti-aliased, textured edge; the truth is each pixel's covered share.
  const w = 160, h = 120, cx = 80.3, cy = 60.7, r = 34.4;
  const next = random(9);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const truth = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let covered = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if ((x + (sx + 0.5) / 4 - cx) ** 2 + (y + (sy + 0.5) / 4 - cy) ** 2 <= r * r) covered++;
    const t = covered / 16, i = y * w + x;
    truth[i] = t;
    const grain = (next() - 0.5) * 30;
    rgba[i * 4] = 230 * t + 60 * (1 - t) + grain; rgba[i * 4 + 1] = 220 * t + 90 * (1 - t) + grain; rgba[i * 4 + 2] = 200 * t + 50 * (1 - t) + grain; rgba[i * 4 + 3] = 255;
  }
  const image = prepareSimilarImage(w, h, rgba);
  const { mask } = selectSimilar(image, [{ x: cx / w, y: cy / h, add: true }]);
  const plain = softEdge(mask.data, w, h);
  const guided = mask.soft!;
  let before = 0, after = 0, count = 0;
  for (let i = 0; i < w * h; i++) {
    if (plain[i] === 0 || plain[i] === 255) { assert.equal(guided[i], plain[i], 'sure pixels are untouched'); continue; }
    before += Math.abs(plain[i] / 255 - truth[i]); after += Math.abs(guided[i] / 255 - truth[i]); count++;
  }
  assert.ok(count > 50);
  assert.ok(after < before, `edge-band error ${(after / count).toFixed(3)} with the photo vs ${(before / count).toFixed(3)} without`);
});
