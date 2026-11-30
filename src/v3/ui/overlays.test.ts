import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evidenceCells, shapeCutsSubject, shareShapes, toggleOverlay } from './overlays';

test('overlays: one at a time; pressing the one on screen switches it off', () => {
  assert.equal(toggleOverlay(null, 'focus'), 'focus');
  assert.equal(toggleOverlay('focus', 'light'), 'light');
  assert.equal(toggleOverlay('light', 'light'), null);
});

test('Share shapes: the largest frame of each shape inside the picture, slid to the subject, never outside', () => {
  const shapes = shareShapes(3 / 2, { x: 0.7, y: 0.4, w: 0.2, h: 0.3 });
  assert.deepEqual(shapes.map((s) => s.id), ['4:5', '1:1', '9:16', '16:9']);
  for (const s of shapes) {
    assert.ok(s.box.x >= 0 && s.box.y >= 0 && s.box.x + s.box.w <= 1 + 1e-9 && s.box.y + s.box.h <= 1 + 1e-9, s.id);
    // The shape's true ratio on a 3:2 picture.
    assert.ok(Math.abs((s.box.w * 1.5) / s.box.h - s.ratio) < 1e-9, s.id);
  }
  const square = shapes.find((s) => s.id === '1:1')!;
  assert.ok(square.box.x > 0.3, 'slid towards the subject on the right');
  assert.equal(shareShapes(16 / 9, null).some((s) => s.id === '16:9'), false, 'the picture’s own shape is left out');
  assert.deepEqual(shareShapes(Number.NaN, null), []);
});

test('Share shapes: a shape that cuts the subject says so', () => {
  const subject = { x: 0.05, y: 0.1, w: 0.9, h: 0.8 };
  const [portrait] = shareShapes(3 / 2, subject);
  assert.equal(shapeCutsSubject(portrait, subject), true);
  const small = { x: 0.45, y: 0.45, w: 0.1, h: 0.1 };
  assert.equal(shapeCutsSubject(shareShapes(3 / 2, small)[0], small), false);
});

test('evidence cells: only cells of at least a quarter strength are drawn', () => {
  const cells = evidenceCells({ w: 2, h: 2, cells: Uint8Array.from([0, 200, 63, 64]) });
  assert.deepEqual(cells, [{ x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }]);
  assert.deepEqual(evidenceCells(null), []);
});
