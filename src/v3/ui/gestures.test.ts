import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ZOOM_MAX, ZOOM_MIN, clampPan, clampZoom, classifySwipe, pinchScale, wheelScale, withinSlop, zoomAbout, zoomStep,
  dragFollow, easeOutCubic, panLimits, releaseVelocity, rubberPan, rubberScale, settleZoom, springStep, swipeRelease, zoomAboutFree,
} from './gestures';
import { chooseKeyAction, editKeyAction } from './keys';

const none = { inField: false, onButton: false };

test('gestures: a quick sideways flick is a swipe; left is next, right is previous', () => {
  assert.equal(classifySwipe(-120, 10, 200), 'next');
  assert.equal(classifySwipe(140, -20, 300), 'previous');
});

test('gestures: short, mostly vertical or slow moves are not swipes', () => {
  assert.equal(classifySwipe(-30, 0, 100), null, 'too short');
  assert.equal(classifySwipe(-90, 80, 200), null, 'too diagonal');
  assert.equal(classifySwipe(-200, 0, 1500), null, 'too slow');
  assert.equal(classifySwipe(Number.NaN, 0, 100), null);
});

test('gestures: zoom stays between fit and 400%, and steps through 150, 200, 300 and 400%', () => {
  assert.equal(clampZoom(0.2), ZOOM_MIN);
  assert.equal(clampZoom(9), ZOOM_MAX);
  assert.equal(clampZoom(Number.NaN), ZOOM_MIN);
  assert.equal(zoomStep(1, 1), 1.5);
  assert.equal(zoomStep(1.5, 1), 2);
  assert.equal(zoomStep(4, 1), 4);
  assert.equal(zoomStep(2.4, -1), 2, 'a pinch between steps goes to the step below');
  assert.equal(zoomStep(1.5, -1), 1);
  assert.equal(zoomStep(1, -1), 1);
});

test('gestures: pinching apart zooms in, together zooms out, never past the limits', () => {
  assert.equal(pinchScale(1, 100, 200), 2);
  assert.equal(pinchScale(2, 200, 100), 1);
  assert.equal(pinchScale(1, 100, 1000), ZOOM_MAX);
  assert.equal(pinchScale(1.5, 0, 100), 1.5, 'no start distance keeps the scale');
  assert.ok(wheelScale(1, -100) > 1, 'Ctrl + wheel up zooms in');
  assert.equal(wheelScale(1, 100), 1, 'cannot zoom out past fit');
});

test('gestures: a zoomed picture can move only as far as it still covers the frame', () => {
  assert.deepEqual(clampPan({ x: 500, y: -500 }, 2, 400, 300), { x: 200, y: -150 });
  assert.deepEqual(clampPan({ x: 50, y: 20 }, 1, 400, 300), { x: 0, y: 0 }, 'no movement at fit');
  assert.deepEqual(clampPan({ x: Number.NaN, y: 10 }, 2, 400, 300), { x: 0, y: 10 });
});

test('gestures: zooming about a point keeps that point under the finger; back to fit re-centres', () => {
  const point = { x: 100, y: 50 };
  const pan = zoomAbout({ x: 0, y: 0 }, 1, 2, point);
  // The image point under the finger was at (point - pan) / scale before and after.
  assert.deepEqual({ x: (point.x - pan.x) / 2, y: (point.y - pan.y) / 2 }, { x: 100, y: 50 });
  assert.deepEqual(zoomAbout({ x: 40, y: 40 }, 2, 1, point), { x: 0, y: 0 });
});

test('gestures: a press that hardly moves is still a hold or a tap', () => {
  assert.equal(withinSlop(3, 4), true);
  assert.equal(withinSlop(12, 0), false);
});

test('keys: + and - zoom the large view on Choose, without taking the star keys', () => {
  assert.deepEqual(chooseKeyAction({ key: '+' }, none), { type: 'zoom', direction: 1 });
  assert.deepEqual(chooseKeyAction({ key: '=' }, none), { type: 'zoom', direction: 1 });
  assert.deepEqual(chooseKeyAction({ key: '-' }, none), { type: 'zoom', direction: -1 });
  assert.deepEqual(chooseKeyAction({ key: '0' }, none), { type: 'rating', value: 0 }, '0 still clears the stars');
});

test('keys: + - and 0 zoom and fit on Edit best, but not inside a slider', () => {
  assert.deepEqual(editKeyAction({ key: '+' }, none), { type: 'zoomIn' });
  assert.deepEqual(editKeyAction({ key: '-' }, none), { type: 'zoomOut' });
  assert.deepEqual(editKeyAction({ key: '0' }, none), { type: 'zoomFit' });
  assert.equal(editKeyAction({ key: '-' }, { inField: true, onButton: false }), null);
  assert.equal(editKeyAction({ key: '0', ctrlKey: true }, none), null, 'Ctrl+0 stays the browser\'s');
});

test('pinch: 1:1 inside the limits, a rubber band past fit and the largest zoom, never stopping dead', () => {
  assert.equal(rubberScale(2, 4), 2);
  assert.equal(rubberScale(1, 4), 1);
  const under = rubberScale(0.5, 4), wayUnder = rubberScale(0.25, 4);
  assert.ok(under < 1 && under > 0.5, 'past fit it still follows, with resistance');
  assert.ok(wayUnder < under, 'further still goes further');
  const over = rubberScale(8, 4);
  assert.ok(over > 4 && over < 8);
  assert.equal(rubberScale(Number.NaN, 4), 1);
});

test('pinch: the point under the fingers stays under them, even past fit', () => {
  const pan = { x: 10, y: -20 }, point = { x: 50, y: 30 };
  const after = zoomAboutFree(pan, 2, 3, point);
  // The picture point under the fingers before: (point - pan) / 2; after: (point - after) / 3. The same point.
  assert.deepEqual({ x: (point.x - after.x) / 3, y: (point.y - after.y) / 3 }, { x: (point.x - pan.x) / 2, y: (point.y - pan.y) / 2 });
  const below = zoomAboutFree({ x: 0, y: 0 }, 1, 0.8, point);
  assert.ok(below.x !== 0, 'past fit it is not snapped to the centre while the fingers are down');
});

test('pan past its limit follows with resistance; inside it is exact', () => {
  const frame = { width: 400, height: 600 };
  const limit = panLimits(2, frame, null);
  assert.deepEqual(limit, { x: 200, y: 300 });
  assert.deepEqual(rubberPan({ x: 150, y: -250 }, limit, frame), { x: 150, y: -250 });
  const out = rubberPan({ x: 300, y: 0 }, limit, frame);
  assert.ok(out.x > 200 && out.x < 300);
  assert.ok(rubberPan({ x: 600, y: 0 }, limit, frame).x > out.x, 'more pull, more travel');
  assert.deepEqual(panLimits(0.7, frame, null), { x: 0, y: 0 });
});

test('a release settles inside the limits: at fit when near or under it, at 100% when near it, about the fingers', () => {
  const frame = { width: 400, height: 600 };
  assert.deepEqual(settleZoom(0.7, { x: 30, y: 10 }, { x: 0, y: 0 }, frame, null, 4), { scale: 1, pan: { x: 0, y: 0 } });
  assert.deepEqual(settleZoom(1.02, { x: 3, y: 1 }, { x: 0, y: 0 }, frame, null, 4), { scale: 1, pan: { x: 0, y: 0 } });
  const top = settleZoom(5, { x: 0, y: 0 }, { x: 0, y: 0 }, frame, null, 4);
  assert.equal(top.scale, 4);
  const snapped = settleZoom(2.9, { x: 0, y: 0 }, { x: 0, y: 0 }, frame, null, 4, 3);
  assert.equal(snapped.scale, 3, 'within 8% of 100% lands on 100%');
  assert.equal(settleZoom(2.5, { x: 0, y: 0 }, { x: 0, y: 0 }, frame, null, 4, 3).scale, 2.5, 'otherwise where it was left');
  const kept = settleZoom(2, { x: 500, y: 0 }, { x: 0, y: 0 }, frame, null, 4);
  assert.deepEqual(kept.pan, { x: 200, y: 0 }, 'pulled back to cover the frame');
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.5);
});

test('organic swipe: follows 1:1 toward a photo, gives toward an end; far or quick goes on, short or slow springs back', () => {
  const both = { next: true, previous: true }, first = { next: true, previous: false };
  assert.equal(dragFollow(-120, both, 600), -120);
  const end = dragFollow(120, first, 600);
  assert.ok(end > 0 && end < 120, 'toward the first photo\'s nothing it gives with resistance');
  assert.equal(swipeRelease(-260, 10, -0.1, 600, both), 'next', 'past 35% of the frame, even slowly');
  assert.equal(swipeRelease(80, 5, 0.9, 600, both), 'previous', 'a quick flick');
  assert.equal(swipeRelease(-80, 5, -0.1, 600, both), null, 'short and slow springs back');
  assert.equal(swipeRelease(-80, 5, 0.9, 600, both), null, 'a flick back the other way springs back');
  assert.equal(swipeRelease(260, 0, 1, 600, first), null, 'no photo before the first');
  assert.equal(swipeRelease(-100, 160, -1, 600, both), null, 'across the axis is not a swipe');
  assert.equal(releaseVelocity([{ t: 0, at: 0 }, { t: 100, at: -50 }, { t: 140, at: -90 }, { t: 160, at: -120 }]), -70 / 60);
  assert.equal(releaseVelocity([{ t: 0, at: 0 }]), 0);
  // A busy page delivered the moves and the lift together: still a flick, from the touch-down.
  assert.equal(releaseVelocity([{ t: 0, at: 0 }, { t: 40, at: -80 }, { t: 40, at: -80 }]), -2);
});

test('the spring brings a photo home with a little bounce and comes to rest', () => {
  let s = { x: 120, v: 0, done: false };
  let min = Infinity, steps = 0;
  while (!s.done && steps < 600) { s = springStep(s.x, s.v, 1 / 60); min = Math.min(min, s.x); steps += 1; }
  assert.ok(s.done && s.x === 0, 'at rest at home');
  assert.ok(steps > 6 && steps < 120, `settles in a fraction of a second (${steps} frames)`);
  assert.ok(min < 0 && min > -20, 'a small overshoot, not a wobble');
});
