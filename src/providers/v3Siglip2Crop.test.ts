import assert from 'node:assert/strict';
import test from 'node:test';

const { subjectCrop, SMALL_SUBJECT_SHARE } = await import('./v3Models/siglip2Labels');
const { thisDevice } = await import('./v3Models/gate');

test('a small subject is read again on a square crop with room round it, inside the frame', () => {
  // A heron far off: 2.4% x 7% of a 512 x 384 preview.
  const crop = subjectCrop({ x: 0.416, y: 0.543, w: 0.024, h: 0.071 }, 512, 384)!;
  assert.ok(crop);
  const side = crop.w * 512;
  assert.ok(Math.abs(side - crop.h * 384) < 1e-6, 'square in pixels');
  assert.ok(side >= 0.2 * 384 - 1e-6 && side <= 384);
  assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.w <= 1 + 1e-9 && crop.y + crop.h <= 1 + 1e-9);
  // The subject is inside the crop.
  assert.ok(crop.x <= 0.416 && crop.x + crop.w >= 0.44 && crop.y <= 0.543 && crop.y + crop.h >= 0.614);
});

test('a subject at the edge stays inside the frame', () => {
  const crop = subjectCrop({ x: 0.97, y: 0.0, w: 0.03, h: 0.05 }, 400, 300)!;
  assert.ok(crop.x + crop.w <= 1 + 1e-9 && crop.y >= 0);
});

test('no crop for a large subject, no box, or a bad box: the whole-frame answer stands', () => {
  assert.equal(subjectCrop({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, 512, 384), null);
  assert.ok(0.5 * 0.5 >= SMALL_SUBJECT_SHARE);
  assert.equal(subjectCrop(null, 512, 384), null);
  assert.equal(subjectCrop({ x: 0.1, y: 0.1, w: 0, h: 0.1 }, 512, 384), null);
  assert.equal(subjectCrop({ x: Number.NaN, y: 0.1, w: 0.1, h: 0.1 }, 512, 384), null);
});

test('outside the desktop app and without the development switch, desktop-only packs are not offered', () => {
  assert.equal(thisDevice(), 'phone');
});
