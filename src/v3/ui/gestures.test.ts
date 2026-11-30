import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ZOOM_MAX, ZOOM_MIN, clampPan, clampZoom, classifySwipe, pinchScale, wheelScale, withinSlop, zoomAbout, zoomStep,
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
