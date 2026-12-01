import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOST_PERCENT, TILE, clampCanvasPan, fitRatio, fittedSize, maxScale, navigatorBox, needsDetail, nextZoomScale, nudgePan,
  panForNavigator, scaleForPercent, tileRects, truePercent, visibleRect,
} from './canvasView';

const frame = { width: 800, height: 600 };
const pixels = { width: 8000, height: 6000 };

test('canvas: fit never enlarges a small picture, and says the true percentage', () => {
  assert.equal(fitRatio(frame, { width: 400, height: 300 }), 1, 'a small picture shows at 100%');
  assert.equal(fitRatio(frame, pixels), 0.1);
  assert.equal(truePercent(1, 0.1), 10);
  assert.equal(truePercent(10, 0.1), 100);
  assert.deepEqual(fittedSize(pixels, 0.1), { width: 800, height: 600 });
  assert.equal(fitRatio({ width: 0, height: 0 }, pixels), 1, 'no frame yet: no guess');
});

test('canvas: Fit, 100% and 200% are one press; the most is 400% of the pixels', () => {
  assert.equal(scaleForPercent(1, 0.1), 10);
  assert.equal(scaleForPercent(2, 0.1), 20);
  assert.equal(maxScale(0.1), MOST_PERCENT / 0.1);
  assert.equal(scaleForPercent(9, 0.1), maxScale(0.1), 'kept at the most');
  assert.equal(scaleForPercent(0.01, 0.1), 1, 'never below fit');
});

test('canvas: + and − walk true-percentage stops with fit as a stop', () => {
  const r = 0.1;
  const in1 = nextZoomScale(1, r, 1);
  assert.equal(Math.round(in1 * r * 1000) / 1000, 0.125, 'fit (10%) → 12.5%');
  let s = 1;
  for (let i = 0; i < 30; i += 1) s = nextZoomScale(s, r, 1);
  assert.equal(Math.round(s * r * 100), 400, 'stops at 400%');
  assert.equal(nextZoomScale(scaleForPercent(1, r), r, -1) * r, 2 / 3, '100% → 67%');
  let out = scaleForPercent(1, r);
  for (let i = 0; i < 30; i += 1) out = nextZoomScale(out, r, -1);
  assert.equal(out, 1, 'back to fit');
  // A small picture (ratio 1): fit is 100%, + is 150% (as the smoke spec expects).
  assert.equal(nextZoomScale(1, 1, 1), 1.5);
});

test('canvas: the visible part, in original pixels, follows zoom and pan', () => {
  assert.deepEqual(visibleRect(frame, pixels, 1, { x: 0, y: 0 }), { x: 0, y: 0, width: 8000, height: 6000 });
  const at100 = visibleRect(frame, pixels, 10, { x: 0, y: 0 })!;
  assert.deepEqual(at100, { x: 3600, y: 2700, width: 800, height: 600 });
  // Moving the picture right (pan +x) shows more of its left side.
  const moved = visibleRect(frame, pixels, 10, { x: 1000, y: 0 })!;
  assert.ok(moved.x < at100.x);
  assert.equal(visibleRect({ width: 0, height: 0 }, pixels, 1, { x: 0, y: 0 }), null);
});

test('canvas: detail tiles only past what the review picture holds, middle first, on a fixed grid', () => {
  assert.equal(needsDetail(1, 0.1, 2560, 8000), false, 'fit');
  assert.equal(needsDetail(10, 0.1, 2560, 8000), true, '100% of an 8000 px picture needs tiles');
  assert.equal(needsDetail(10, 1, 600, 600), false, 'the review picture is the whole picture');
  const tiles = tileRects({ x: 3600, y: 2700, width: 800, height: 600 }, pixels);
  assert.ok(tiles.length >= 4 && tiles.length <= 9);
  for (const t of tiles) assert.equal(t.x % TILE, 0);
  const centre = tiles[0];
  assert.ok(centre.x <= 4000 && centre.x + centre.width >= 3600, 'the middle comes first');
  const edge = tileRects({ x: 7900, y: 5900, width: 100, height: 100 }, pixels);
  assert.deepEqual(edge.map((t) => [t.width, t.height]), [[8000 - 15 * TILE, 6000 - 11 * TILE]], 'cut at the picture edge');
  assert.ok(tileRects({ x: 0, y: 0, width: 8000, height: 6000 }, pixels, TILE, 20).length === 20, 'capped');
});

test('canvas: detail tiles count device pixels (DPR 1, 2, 3), and "100%" is unchanged', () => {
  // A Z 8 frame (8256 px wide) with the usual 2560 px review picture, at 20% (scale × ratio = 0.2).
  const ratio = 0.1, scale = 2;
  assert.equal(needsDetail(scale, ratio, 2560, 8256), false, 'DPR 1: 0.2 image px per CSS px is within the review picture');
  assert.equal(needsDetail(scale, ratio, 2560, 8256, 1), false, 'DPR 1 said out loud');
  assert.equal(needsDetail(scale, ratio, 2560, 8256, 2), true, 'DPR 2: 0.4 image px per device px is past the review picture');
  assert.equal(needsDetail(scale, ratio, 2560, 8256, 3), true, 'DPR 3: 0.6 image px per device px');
  assert.equal(needsDetail(1.4, ratio, 2560, 8256, 2), false, 'DPR 2 at 14%: 0.28 is still within it');
  assert.equal(needsDetail(1, 0.1, 2560, 8256, 3), false, 'DPR 3 at a 10% fit: 0.3 is within 0.31 × 1.05');
  assert.equal(needsDetail(10, 1, 600, 600, 3), false, 'the review picture is the whole picture, whatever the density');
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(needsDetail(scale, ratio, 2560, 8256, bad), false, `a bad density (${bad}) counts as 1`);
  }
  // At fit the review picture is shown, never tiles: a 5K screen's ~2000 px wide frame fits an 8256 px original at
  // 0.227, which is 0.454 original px per device px at DPR 2 (past 0.326), yet the photo is only being looked at.
  assert.equal(needsDetail(1, 0.227, 2560, 8256, 2), false, 'DPR 2 at fit on a large screen: no tiles');
  assert.equal(needsDetail(1, 0.227, 2560, 8256, 3), false, 'DPR 3 at fit: no tiles');
  assert.equal(needsDetail(1.001, 0.227, 2560, 8256, 2), false, 'a hair past fit is still fit');
  assert.equal(needsDetail(1.2, 0.227, 2560, 8256, 2), true, 'zoomed in a little on that screen: tiles');
  // What "100%" means is the owner's call: it stays one original pixel per CSS pixel.
  assert.equal(truePercent(10, 0.1), 100);
  assert.equal(scaleForPercent(1, 0.1), 10);
});

test('canvas: the navigator box and moving the view from it stay inside the limits', () => {
  assert.deepEqual(navigatorBox(null, pixels), { x: 0, y: 0, w: 1, h: 1 });
  const box = navigatorBox({ x: 3600, y: 2700, width: 800, height: 600 }, pixels);
  assert.deepEqual(box, { x: 0.45, y: 0.45, w: 0.1, h: 0.1 });
  const content = fittedSize(pixels, 0.1);
  const centred = panForNavigator(0.5, 0.5, 10, frame, content, 0.1);
  assert.deepEqual(centred, { x: -0, y: -0 });
  const corner = panForNavigator(0, 0, 10, frame, content, 0.1);
  const limit = clampCanvasPan({ x: 1e9, y: 1e9 }, 10, frame, content, 0.1);
  assert.deepEqual(corner, limit, 'the top-left corner is as far as the view can go');
  assert.deepEqual(nudgePan({ x: 0, y: 0 }, 'ArrowLeft', false, frame), { x: 80, y: 0 });
  assert.deepEqual(nudgePan({ x: 0, y: 0 }, 'ArrowDown', true, frame), { x: 0, y: -300 });
  assert.equal(nudgePan({ x: 0, y: 0 }, 'KeyA', false, frame), null);
});

// Owner, 1 Dec 2026: 100% "says full detail but it still doesn't look it". Tiles drawn inside the scaled zoom layer land
// on fractional device pixels and are blended; drawn in screen space they land on whole device pixels.
test('detail tiles in screen space: at 100% each tile is its own size on whole device pixels, and neighbours meet', async () => {
  const { tileScreenRects, scaleForPercent, fitRatio } = await import('./canvasView');
  const pixels = { width: 6048, height: 4032 }, frame = { width: 1101.3, height: 733.7 };
  for (const dpr of [1, 1.25, 1.5, 2]) {
    const ratio = fitRatio(frame, pixels);
    const scale = scaleForPercent(1, ratio * dpr);
    const pan = { x: 123.37, y: -45.81 };
    const rects = [{ x: 2048, y: 1536, width: 512, height: 512 }, { x: 2560, y: 1536, width: 512, height: 512 }, { x: 5632, y: 3584, width: 416, height: 448 }];
    const [a, b, c] = tileScreenRects(rects, pixels, frame, { scale, pan }, ratio, dpr);
    for (const r of [a, b, c]) assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y), `whole device pixels at dpr ${dpr}`);
    assert.deepEqual([a.width, a.height, b.width, c.width, c.height], [512, 512, 512, 416, 448], `copied pixel for pixel at dpr ${dpr}`);
    assert.equal(b.x, a.x + a.width, 'neighbours meet without a gap or overlap');
  }
});

test('percentages in device pixels: 100% on a 1.5x screen is two thirds of a CSS pixel per original pixel', async () => {
  const { scaleForPercent, truePercent, fitRatio } = await import('./canvasView');
  const ratio = fitRatio({ width: 1200, height: 800 }, { width: 6048, height: 4032 });
  const scale = scaleForPercent(1, ratio * 1.5);
  assert.ok(Math.abs(scale * ratio - 1 / 1.5) < 1e-9);
  assert.equal(truePercent(scale, ratio * 1.5), 100);
  assert.equal(truePercent(scale, ratio), 67, 'the same view was "67%" in CSS pixels');
});
