import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitRatio, fittedSize, keptViewOf, truePercent, visibleRect, zoomForKept, type Size } from './canvasView';
import { carriedZoom } from './zoomCarry';

const frame: Size = { width: 1200, height: 800 };
/** Edit's geometry for a photo of these pixels on a screen of `dpr` device pixels per CSS pixel. */
const geometryOf = (pixels: Size, dpr = 1) => {
  const ratio = fitRatio(frame, pixels);
  return { frame, pixels, content: fittedSize(pixels, ratio), ratio: ratio * dpr };
};
const landscape = geometryOf({ width: 6000, height: 4000 });
const portrait = geometryOf({ width: 4000, height: 6000 });

test('the next photo of the same size opens at the same percent and the same spot', () => {
  const at100 = zoomForKept({ percent: 1, fx: 0.7, fy: 0.3 }, landscape);
  assert.equal(truePercent(at100.scale, landscape.ratio), 100);
  const kept = keptViewOf(at100, landscape)!;
  assert.ok(Math.abs(kept.percent - 1) < 1e-9);
  assert.ok(Math.abs(kept.fx - 0.7) < 1e-9 && Math.abs(kept.fy - 0.3) < 1e-9);
  assert.deepEqual(zoomForKept(kept, landscape), at100, 'the same view again');
});

test('Fit stays Fit: nothing is carried from a fitted photo', () => {
  assert.equal(keptViewOf({ scale: 1, pan: { x: 0, y: 0 } }, landscape), null);
  assert.equal(keptViewOf({ scale: 2, pan: { x: 0, y: 0 } }, null), null, 'no geometry yet: nothing to carry');
});

test('a portrait after a landscape keeps the percent and stays inside the picture', () => {
  // 100% near the right edge of a landscape: a portrait is narrower, so the spot is moved in only as far as needed.
  const kept = keptViewOf(zoomForKept({ percent: 1, fx: 0.95, fy: 0.5 }, landscape), landscape)!;
  const view = zoomForKept(kept, portrait);
  assert.equal(truePercent(view.scale, portrait.ratio), 100, 'the same true percent');
  const seen = visibleRect(frame, portrait.pixels, view.scale, view.pan)!;
  assert.ok(seen.x >= 0 && seen.x + seen.width <= portrait.pixels.width + 1e-6, 'never past the picture');
  assert.ok(Math.abs(seen.y + seen.height / 2 - 3000) < 1, 'the same height in the picture');
});

test('percent counts device pixels, and a percent below the new photo\'s fit opens it fitted', () => {
  const retina = geometryOf({ width: 6000, height: 4000 }, 2);
  const view = zoomForKept({ percent: 1, fx: 0.5, fy: 0.5 }, retina);
  assert.ok(Math.abs(view.scale * retina.ratio - 1) < 1e-9, '100% = one photo pixel per device pixel');
  const small = geometryOf({ width: 800, height: 600 }); // shown at its own size, so its fit is already 100%
  assert.deepEqual(zoomForKept({ percent: 0.5, fx: 0.2, fy: 0.2 }, small), { scale: 1, pan: { x: 0, y: 0 } });
});

test('Choose\'s large view: the zoom carries to the next photo, never across places', () => {
  const zoomed = { scale: 2.5, pan: { x: -120, y: 40 } };
  const fit = { scale: 1, pan: { x: 0, y: 0 } };
  assert.deepEqual(carriedZoom({ key: 'p1', value: zoomed }, 'p2', true), zoomed, 'next photo: same zoom and spot');
  assert.deepEqual(carriedZoom({ key: 'p1', value: zoomed }, 'p2', false), fit, 'without carry: fit, as before');
  assert.deepEqual(carriedZoom({ key: null, value: zoomed }, 'p2', true), fit, 'opening the large view starts at fit');
  assert.deepEqual(carriedZoom({ key: 'p1', value: zoomed }, null, true), fit, 'closing it lets the zoom go');
  assert.deepEqual(carriedZoom({ key: 'p2', value: zoomed }, 'p2', true), zoomed);
});
