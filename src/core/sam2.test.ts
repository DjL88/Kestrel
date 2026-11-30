import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SAM2_INPUT, SAM2_LOW_RES, readSam2Answer, sam2BoxMask, sam2FromUnitPlanar, sam2PixelValues, sam2PixelValuesFrom, sam2Points,
  sam2SeesNoObject, sam2TapMask, sam2Upsample,
} from './sam2';
import { samInput } from './efficientSam';

const LOW = SAM2_LOW_RES * SAM2_LOW_RES;

/** Three candidate logit maps over the square: a disc of radius r (in 256 cells) centred at (cx, cy), +8 inside, -8 out. */
function discs(specs: Array<{ cx: number; cy: number; r: number }>): Float32Array {
  const out = new Float32Array(specs.length * LOW);
  specs.forEach(({ cx, cy, r }, c) => {
    for (let y = 0; y < SAM2_LOW_RES; y += 1) for (let x = 0; x < SAM2_LOW_RES; x += 1) {
      out[c * LOW + y * SAM2_LOW_RES + x] = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r ? 8 : -8;
    }
  });
  return out;
}

test('pixel values: ImageNet normalisation, planar, the same from a canvas picture and from the 0..1 planar input', () => {
  const size = 4;
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i += 1) rgba.set([255, 128, 0, 255], i * 4);
  const values = sam2PixelValues(rgba, size);
  assert.equal(values.length, 3 * size * size);
  assert.ok(Math.abs(values[0] - (1 - 0.485) / 0.229) < 1e-5);
  assert.ok(Math.abs(values[size * size] - (128 / 255 - 0.456) / 0.224) < 1e-5);
  assert.ok(Math.abs(values[2 * size * size] - (0 - 0.406) / 0.225) < 1e-5);
  const full = new Uint8ClampedArray(SAM2_INPUT * SAM2_INPUT * 4).fill(200);
  const a = sam2PixelValues(full), b = sam2FromUnitPlanar(samInput(full));
  assert.ok(Math.abs(a[12345] - b[12345]) < 1e-5 && Math.abs(a[2 * SAM2_INPUT * SAM2_INPUT + 7] - b[2 * SAM2_INPUT * SAM2_INPUT + 7]) < 1e-5);
  assert.throws(() => sam2PixelValues(new Uint8ClampedArray(8), size), RangeError);
});

test('pixel values from any size: stretched to the square, a flat picture stays flat, left and right halves stay apart', () => {
  const w = 300, h = 120;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) rgba.set(x < w / 2 ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * w + x) * 4);
  const out = sam2PixelValuesFrom(rgba, w, h, 64);
  const at = (x: number, y: number) => out[y * 64 + x];
  assert.ok(Math.abs(at(2, 10) - (0 - 0.485) / 0.229) < 1e-4, 'left is black');
  assert.ok(Math.abs(at(60, 50) - (1 - 0.485) / 0.229) < 1e-4, 'right is white');
  assert.throws(() => sam2PixelValuesFrom(rgba, 0, h), RangeError);
});

test('points: taps and boxes in mask pixels are scaled into the 1024 square, x and y separately, with int64 labels', () => {
  const feeds = sam2Points({ box: { x: 10, y: 20, w: 100, h: 50 }, taps: [{ x: 50, y: 40, add: false }] }, { w: 512, h: 256 });
  assert.ok(feeds);
  assert.equal(feeds.count, 3);
  assert.deepEqual([...feeds.points], [20, 80, 220, 280, 100, 160]);
  assert.deepEqual([...feeds.labels], [2n, 3n, 0n]);
  assert.equal(sam2Points({ taps: [{ x: 1, y: 1, add: false }] }, { w: 10, h: 10 }), null, 'only a removal: nothing to go on');
  const clamped = sam2Points({ taps: [{ x: 2000, y: -5, add: true }] }, { w: 1000, h: 1000 });
  assert.deepEqual([...clamped!.points], [1024, 0]);
});

test('upsample: the 256-cell logits become a mask of the photo\'s own shape, the edge between cells', () => {
  const low = discs([{ cx: 128, cy: 128, r: 64 }]);
  const up = sam2Upsample(low, 1, 400, 200);
  assert.equal(up.length, 400 * 200);
  assert.ok(up[100 * 400 + 200] > 0, 'centre inside');
  assert.ok(up[5 * 400 + 5] < 0, 'corner outside');
  // A circle on the square is an ellipse on a 2:1 photo: half the width reaches 100 px, half the height 50 px.
  assert.ok(up[100 * 400 + 200 + 90] > 0 && up[100 * 400 + 200 + 110] < 0);
  assert.ok(up[(100 + 45) * 400 + 200] > 0 && up[(100 + 55) * 400 + 200] < 0);
  assert.throws(() => sam2Upsample(new Float32Array(10), 1, 10, 10));
});

test('answer: checked shapes; an object score below zero means nothing is there', () => {
  const logits = discs([{ cx: 128, cy: 128, r: 20 }, { cx: 128, cy: 128, r: 40 }, { cx: 128, cy: 128, r: 60 }]);
  const answer = readSam2Answer({
    pred_masks: { data: logits, dims: [1, 1, 3, 256, 256] }, iou_scores: { data: Float32Array.from([0.5, 0.95, 0.7]), dims: [1, 1, 3] },
    object_score_logits: { data: Float32Array.from([12]), dims: [1, 1, 1] },
  });
  assert.equal(answer.candidates, 3);
  assert.equal(sam2SeesNoObject(answer), false);
  assert.equal(sam2SeesNoObject({ objectScore: -3 }), true);
  assert.throws(() => readSam2Answer({ pred_masks: { data: new Float32Array(5), dims: [1, 1, 1, 2, 2] }, iou_scores: { data: new Float32Array(1), dims: [1, 1, 1] } }));
  assert.throws(() => readSam2Answer({}));
  const box = sam2BoxMask(answer, { w: 256, h: 256 });
  assert.ok(box);
  assert.ok(Math.abs(box.coverage - (Math.PI * 40 * 40) / LOW) < 0.01, 'the best-rated candidate (r 40)');
  assert.equal(sam2BoxMask({ ...answer, objectScore: -1 }, { w: 256, h: 256 }), null);
});

test('tap: a first tap takes the whole subject (the largest object rated nearly as well), as tap-to-select did', () => {
  const logits = discs([{ cx: 128, cy: 128, r: 15 }, { cx: 128, cy: 128, r: 50 }, { cx: 128, cy: 128, r: 120 }]);
  const answer = { logits, scores: Float32Array.from([0.95, 0.9, 0.6]), candidates: 3, objectScore: 5 };
  const mask = sam2TapMask(answer, { w: 256, h: 256 }, { taps: [{ x: 128, y: 128, add: true }] });
  assert.ok(mask);
  assert.ok(mask.coverage > 0.1 && mask.coverage < 0.15, `the whole subject (r 50), got ${mask.coverage}`);
  assert.ok(mask.soft && mask.soft.length === 256 * 256);
  const refined = sam2TapMask(answer, { w: 256, h: 256 }, { taps: [{ x: 128, y: 128, add: true }, { x: 10, y: 10, add: false }] });
  assert.ok(refined && refined.coverage < 0.02, 'with a second tap the model\'s best is kept');
});
