import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HANDLE_VISIBLE_PX, hitRadius, nudgeShare, screenScaleOf, separatedOffset, unitFor, visibleOvalHandles, visibleRadius,
} from './outlineHandleScale.ts';

test('handle radii are the same on screen at 100% and 800% zoom', () => {
  for (const scale of [0.25, 1, 8]) {
    const unit = unitFor(scale, 4000);
    assert.ok(Math.abs(visibleRadius(unit) * scale * 2 - HANDLE_VISIBLE_PX) < 1e-9, 'visible diameter in screen px');
    assert.ok(Math.abs(hitRadius(unit, false) * scale * 2 - 24) < 1e-9, 'mouse hit area');
    assert.ok(Math.abs(hitRadius(unit, true) * scale * 2 - 44) < 1e-9, 'touch hit area');
  }
  assert.equal(unitFor(null, 6000), 10, 'an unmeasured scale falls back to a sensible size');
});

test('the screen scale counts the fit and a CSS zoom transform', () => {
  // A 4000 x 3000 picture fitted into 800 x 600 is 0.2 px per picture px; at 800% zoom the box is drawn 8 times wider.
  assert.equal(screenScaleOf({ width: 4000, height: 3000 }, { width: 800, height: 600 }, { width: 800, height: 600 }, 'meet'), 0.2);
  assert.ok(Math.abs(screenScaleOf({ width: 4000, height: 3000 }, { width: 800, height: 600 }, { width: 6400, height: 4800 }, 'meet')! - 1.6) < 1e-9);
  assert.equal(screenScaleOf({ width: 0, height: 3000 }, { width: 800, height: 600 }, { width: 800, height: 600 }, 'meet'), null);
});

test('a small oval drops the height handle, a large one keeps all three', () => {
  assert.deepEqual(visibleOvalHandles(300, 200, 1), ['centre', 'width', 'height']);
  assert.deepEqual(visibleOvalHandles(10, 10, 1), ['centre', 'width']);
  // The same oval at 800% zoom is big on screen again.
  assert.deepEqual(visibleOvalHandles(10, 10, 8), ['centre', 'width', 'height']);
  assert.ok(separatedOffset(2) >= HANDLE_VISIBLE_PX, 'a close handle is pushed clear of the centre one');
  assert.equal(separatedOffset(100), 100);
});

test('arrow-key steps follow the zoom and stay within the old 1% / 5% caps', () => {
  assert.equal(nudgeShare(null, false, 4000), 0.01);
  assert.equal(nudgeShare(0.05, true, 4000), 0.05);
  const small = nudgeShare(8, false, 4000);
  assert.ok(Math.abs(small * 4000 * 8 - 4) < 1e-9, 'four screen pixels at 800%');
  assert.ok(nudgeShare(8, true, 4000) > small);
});
