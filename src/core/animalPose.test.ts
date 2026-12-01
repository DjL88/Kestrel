import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeSimcc, EYE_SCORE_MIN, eyeFromPose, eyeModelSkip, poseCrop, poseInput, POSE_BINS, POSE_INPUT, POSE_POINTS, type PosePoint } from './animalPose';

/** SimCC rows with one peak per point: `at` is [x bin, y bin, peak value] for each point listed; others stay flat. */
function simcc(peaks: Record<number, [number, number, number]>): { x: Float32Array; y: Float32Array } {
  const x = new Float32Array(POSE_POINTS * POSE_BINS).fill(0.05), y = new Float32Array(POSE_POINTS * POSE_BINS).fill(0.05);
  for (const [k, [bx, by, value]] of Object.entries(peaks)) {
    x[Number(k) * POSE_BINS + bx] = value;
    y[Number(k) * POSE_BINS + by] = value;
  }
  return { x, y };
}

test('animal pose: the crop is a square round the subject box, grown by a quarter, centred on it', () => {
  const crop = poseCrop({ x: 0.25, y: 0.5, w: 0.2, h: 0.1 }, 2000, 1000)!;
  assert.equal(crop.side, 400 * 1.25);
  assert.equal(crop.x + crop.side / 2, 700);
  assert.equal(crop.y + crop.side / 2, 550);
  assert.equal(poseCrop({ x: 0.1, y: 0.1, w: 0, h: 0.2 }, 100, 100), null);
  assert.equal(poseCrop({ x: Number.NaN, y: 0, w: 0.1, h: 0.1 }, 100, 100), null);
  assert.equal(poseCrop(null, 100, 100), null);
});

test('animal pose: the input is planar RGB with ImageNet mean and deviation', () => {
  const rgba = new Uint8ClampedArray(POSE_INPUT * POSE_INPUT * 4);
  rgba[0] = 255; rgba[1] = 116; rgba[2] = 0; rgba[3] = 255;
  const input = poseInput(rgba);
  const plane = POSE_INPUT * POSE_INPUT;
  assert.equal(input.length, plane * 3);
  assert.ok(Math.abs(input[0] - (255 - 123.675) / 58.395) < 1e-5, 'red first');
  assert.ok(Math.abs(input[plane] - (116 - 116.28) / 57.12) < 1e-5, 'then green');
  assert.ok(Math.abs(input[2 * plane] - (0 - 103.53) / 57.375) < 1e-5, 'then blue');
  assert.throws(() => poseInput(new Uint8ClampedArray(10)));
});

test('animal pose: SimCC peaks map back through the crop to the picture (bins are half pixels of the input)', () => {
  const crop = { x: 100, y: 50, side: 512 };
  // Left eye at input pixel (64, 128): bins (128, 256). Picture: 100 + 64 * 2 = 228, 50 + 128 * 2 = 306.
  const { x, y } = simcc({ 0: [128, 256, 1.2], 1: [140, 256, 0.4] });
  const points = decodeSimcc(x, y, crop, 1000, 500);
  assert.equal(points.length, POSE_POINTS);
  assert.ok(Math.abs(points[0].x - 0.228) < 1e-9 && Math.abs(points[0].y - 0.612) < 1e-9);
  assert.equal(points[0].score, Math.fround(1.2));
  assert.equal(points[1].score, Math.fround(0.4));
  assert.throws(() => decodeSimcc(new Float32Array(10), y, crop, 1000, 500));
});

test('animal pose: the score is the smaller of the two peaks, and a broken answer scores nothing', () => {
  const { x, y } = simcc({ 0: [10, 10, 1.5] });
  y[10] = 0.3;
  assert.equal(decodeSimcc(x, y, { x: 0, y: 0, side: 256 }, 256, 256)[0].score, Math.fround(0.3));
  x.fill(Number.NaN, 0, POSE_BINS);
  assert.equal(decodeSimcc(x, y, { x: 0, y: 0, side: 256 }, 256, 256)[0].score, 0);
});

const point = (x: number, y: number, score: number): PosePoint => ({ x, y, score });
const region = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };

test('animal pose: the better confident eye inside the subject box is used', () => {
  assert.deepEqual(eyeFromPose([point(0.3, 0.3, 1.1), point(0.35, 0.3, 1.4)], region), { x: 0.35, y: 0.3, score: 1.4, side: 'right' });
  assert.deepEqual(eyeFromPose([point(0.3, 0.3, 1.1), point(0.35, 0.3, 0.2)], region), { x: 0.3, y: 0.3, score: 1.1, side: 'left' });
});

test('animal pose: no eye is guessed when unsure, outside the subject, or off the frame', () => {
  assert.equal(eyeFromPose([point(0.3, 0.3, EYE_SCORE_MIN - 0.01), point(0.35, 0.3, 0.1)], region), null, 'unsure');
  assert.equal(eyeFromPose([point(0.9, 0.9, 1.5), point(0.1, 0.1, 1.5)], region), null, 'outside the subject box');
  assert.equal(eyeFromPose([point(-0.01, 0.5, 1.5), point(Number.NaN, 0.5, 1.5)], { x: -0.5, y: 0, w: 1, h: 1 }), null, 'off the frame');
  assert.equal(eyeFromPose([], region), null);
  // Measured on CC0 bird photos: the eyes inside a bird's box scored 0.13 to 0.42, below the bar.
  assert.equal(eyeFromPose([point(0.3, 0.3, 0.42), point(0.31, 0.3, 0.35)], region), null);
});

test('animal pose: birds and kinds it does not cover are never asked; mammals and unknown kinds are', () => {
  assert.equal(eyeModelSkip('bird'), 'bird');
  for (const kind of ['aircraft', 'landscape', 'insect', 'person', 'flower']) assert.equal(eyeModelSkip(kind), 'notMammal', kind);
  for (const kind of ['mammal', 'animal', 'dog', 'cat', 'horse', null, undefined]) assert.equal(eyeModelSkip(kind), null, String(kind));
});
