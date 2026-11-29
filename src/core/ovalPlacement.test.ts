import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultOval, eyeOval, EYE_CLICK_SHARE, ovalFitToBox, ovalFromDrag, visibleCentre } from './ovalPlacement.ts';

test('a new oval is small: about 12% of the shorter side, centred where asked', () => {
  const landscape = defaultOval(2 / 3, { x: 0.3, y: 0.4 });
  assert.equal(landscape.cx, 0.3);
  assert.equal(landscape.cy, 0.4);
  // Full width is 12% of the shorter side (2/3 of the width): 0.08 widths, so a radius of 0.04.
  assert.ok(Math.abs(landscape.rx * 2 - 0.12 * (2 / 3)) < 1e-3);
  assert.ok(landscape.ry < landscape.rx);
  const portrait = defaultOval(1.5);
  assert.ok(Math.abs(portrait.rx * 2 - 0.12) < 1e-3, 'the shorter side of a portrait is its width');
  assert.deepEqual([portrait.cx, portrait.cy], [0.5, 0.5]);
  assert.equal(defaultOval(2 / 3, { x: 3, y: -1 }).cx, 1, 'a point outside the photo is held on its edge');
});

test('dragging draws the oval in its box; a click or a speck is not a shape', () => {
  const drawn = ovalFromDrag({ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.3 }, 2 / 3)!;
  assert.deepEqual([drawn.cx, drawn.cy], [0.3, 0.25]);
  assert.equal(drawn.rx, 0.1);
  assert.ok(Math.abs(drawn.ry - 0.05 * (2 / 3)) < 1e-3, 'vertical radius is in widths, so it follows the aspect');
  assert.equal(ovalFromDrag({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 2 / 3), null);
  assert.equal(ovalFromDrag({ x: 0.5, y: 0.5 }, { x: 0.501, y: 0.9 }, 2 / 3), null);
});

test('fit to subject is an oval round the box, with a little room', () => {
  const fitted = ovalFitToBox({ x: 0.4, y: 0.3, width: 0.2, height: 0.3 }, 2 / 3)!;
  assert.deepEqual([fitted.cx, fitted.cy], [0.5, 0.45]);
  // Every corner of the box is inside the oval (radii in widths; the box is 0.2 wide and 0.3 * 2/3 = 0.2 widths tall).
  assert.ok((0.1 / fitted.rx) ** 2 + (0.2 / 2 / fitted.ry) ** 2 < 1);
  assert.equal(ovalFitToBox({ x: 0, y: 0, width: 0, height: 1 }, 1), null);
});

test('the visible centre is the middle of the part of the picture on screen', () => {
  const picture = { x: -2000, y: -1000, width: 4000, height: 2000 };
  const view = { x: 0, y: 0, width: 1000, height: 600 };
  const at = visibleCentre(view, picture)!;
  assert.ok(Math.abs(at.x - (500 + 2000) / 4000) < 1e-9);
  assert.ok(Math.abs(at.y - (300 + 1000) / 2000) < 1e-9);
  // A picture smaller than the view: the middle of the picture itself.
  assert.deepEqual(visibleCentre({ x: 0, y: 0, width: 1000, height: 800 }, { x: 100, y: 100, width: 200, height: 100 }), { x: 0.5, y: 0.5 });
  assert.equal(visibleCentre(view, { x: 2000, y: 0, width: 10, height: 10 }), null);
});

test('an eye oval is small and round, sized from the detected eye, and refuses a bad eye', () => {
  const eye = eyeOval({ x: 0.62, y: 0.31, radius: 0.01 }, 2 / 3)!;
  assert.deepEqual([eye.cx, eye.cy], [0.62, 0.31]);
  assert.equal(eye.rx, 0.015);
  assert.equal(eye.ry, eye.rx);
  assert.equal(eyeOval({ x: 0.5, y: 0.5, radius: 0.0001 }, 1)!.rx, 0.005, 'never vanishingly small');
  assert.equal(eyeOval({ x: 0.5, y: 0.5, radius: 0.5 }, 1)!.rx, 0.06, 'never as big as the subject');
  assert.equal(eyeOval({ x: 1.4, y: 0.5, radius: 0.01 }, 1), null);
  assert.equal(eyeOval({ x: Number.NaN, y: 0.5, radius: 0.01 }, 1), null);
  // A click on an eye starts at half the default oval.
  assert.ok(defaultOval(2 / 3, { x: 0.5, y: 0.5 }, EYE_CLICK_SHARE).rx < defaultOval(2 / 3, { x: 0.5, y: 0.5 }).rx);
});
