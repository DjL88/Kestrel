import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepTappedPieces, maskIou, pieceAt, refineTapMask } from './tapMaskRefine';
import { components } from './subjectMaskFusion';

const W = 80, H = 60;

/** A binary mask with filled discs (centre and radius in pixels). */
function discs(list: Array<{ x: number; y: number; r: number }>): Uint8Array {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (list.some((d) => Math.hypot(x + 0.5 - d.x, y + 0.5 - d.y) <= d.r)) out[y * W + x] = 1;
  }
  return out;
}

/** A photo: a light disc on a dark ground (the true edge), RGBA. */
function photo(d: { x: number; y: number; r: number }): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const v = Math.hypot(x + 0.5 - d.x, y + 0.5 - d.y) <= d.r ? 230 : 30;
    out.set([v, v, v, 255], (y * W + x) * 4);
  }
  return out;
}

const count = (m: Uint8Array) => m.reduce((s, v) => s + v, 0);

test('pieceAt finds the piece under the tap, or the nearest within reach, else none', () => {
  const { labels } = components(discs([{ x: 20, y: 20, r: 6 }]), W, H);
  assert.ok(pieceAt(labels, W, H, 20 / W, 20 / H) > 0);
  assert.ok(pieceAt(labels, W, H, 27 / W, 20 / H, 0.03) > 0, 'a tap just off the edge still picks it');
  assert.equal(pieceAt(labels, W, H, 70 / W, 50 / H), 0);
});

test('keepTappedPieces keeps only the tapped piece, not a speck elsewhere', () => {
  const mask = discs([{ x: 20, y: 30, r: 10 }, { x: 65, y: 10, r: 3 }]);
  const kept = keepTappedPieces(mask, W, H, [{ x: 20 / W, y: 30 / H, add: true }])!;
  assert.equal(kept[Math.floor(30) * W + 20], 1);
  assert.equal(kept[10 * W + 65], 0, 'the untapped speck is dropped');
});

test('two adding taps on two objects keep both', () => {
  const mask = discs([{ x: 20, y: 30, r: 8 }, { x: 60, y: 30, r: 8 }]);
  const kept = keepTappedPieces(mask, W, H, [{ x: 20 / W, y: 30 / H, add: true }, { x: 60 / W, y: 30 / H, add: true }])!;
  assert.equal(kept[30 * W + 20], 1);
  assert.equal(kept[30 * W + 60], 1);
});

test('a tap that takes away clears that spot even where the model kept it', () => {
  const mask = discs([{ x: 40, y: 30, r: 20 }]);
  const kept = keepTappedPieces(mask, W, H, [{ x: 40 / W, y: 30 / H, add: true }, { x: 50 / W, y: 30 / H, add: false }])!;
  assert.equal(kept[30 * W + 50], 0);
  assert.equal(kept[30 * W + 30], 1);
});

test('small holes inside the piece are filled', () => {
  const mask = discs([{ x: 40, y: 30, r: 15 }]);
  mask[30 * W + 40] = 0; mask[30 * W + 41] = 0;
  const kept = keepTappedPieces(mask, W, H, [{ x: 35 / W, y: 30 / H, add: true }])!;
  assert.equal(kept[30 * W + 40], 1);
});

test('no piece reached: the largest is kept; nothing at all: null', () => {
  const mask = discs([{ x: 20, y: 20, r: 4 }, { x: 60, y: 40, r: 9 }]);
  const kept = keepTappedPieces(mask, W, H, [{ x: 0.5, y: 0.05, add: true }])!;
  assert.equal(kept[40 * W + 60], 1);
  assert.equal(kept[20 * W + 20], 0);
  assert.equal(keepTappedPieces(new Uint8Array(W * H), W, H, [{ x: 0.5, y: 0.5, add: true }]), null);
});

test('refineTapMask ties a too-big model mask back to the photo edge', () => {
  const truth = { x: 40, y: 30, r: 14 };
  const rough = discs([{ ...truth, r: 16 }]);
  const refined = refineTapMask({ w: W, h: H, data: rough }, photo(truth), [{ x: 0.5, y: 0.5, add: true }])!;
  assert.ok(refined);
  const want = discs([truth]);
  assert.ok(maskIou(refined.data, want) > maskIou(rough, want), `refined ${maskIou(refined.data, want)} vs rough ${maskIou(rough, want)}`);
  assert.ok(refined.coverage > 0 && refined.coverage < 1);
  assert.equal(refined.soft.length, W * H);
  assert.ok(count(refined.data) > 0);
});

test('refineTapMask refuses a mismatched picture and an empty answer', () => {
  assert.equal(refineTapMask({ w: W, h: H, data: discs([{ x: 40, y: 30, r: 10 }]) }, new Uint8ClampedArray(4), [{ x: 0.5, y: 0.5, add: true }]), null);
  assert.equal(refineTapMask({ w: W, h: H, data: new Uint8Array(W * H) }, photo({ x: 1, y: 1, r: 1 }), [{ x: 0.5, y: 0.5, add: true }]), null);
});

test('maskIou', () => {
  assert.equal(maskIou([1, 1, 0, 0], [1, 0, 1, 0]), 1 / 3);
  assert.equal(maskIou([0, 0], [0, 0]), 0);
  assert.equal(maskIou([1, 1], [1, 1]), 1);
});
