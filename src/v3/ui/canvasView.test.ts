import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOST_PERCENT, MOST_TILES, TILE, clampCanvasPan, detailStep, fitRatio, fittedSize, maxScale, navigatorBox, needsDetail, nextZoomScale, nudgePan,
  panForNavigator, scaleForPercent, tileGeneration, tileRects, tilesToAsk, truePercent, visibleRect, compareOnPicture,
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

test('canvas: any enlargement of the review picture on device pixels asks for detail (the owner\'s 2880 × 1620 screen at 150%)', () => {
  // A 45 MP frame (8256 px) at Fit in Edit on a 1,920 × 1,080 CSS window at DPR 1.5 (measured: "Zoom 17%"): the review
  // picture (2560 px) is drawn at 0.84 device px per pixel there, so no detail.
  const ratio = 0.17;
  assert.equal(needsDetail(1, ratio, 2560, 8256, 1.5), false, 'Fit: shown smaller than it is');
  // One step in (33%): 0.5 device px per original px, the review picture holds 0.31: enlarged 1.6 times, so detail.
  assert.equal(needsDetail(0.33 / ratio, ratio, 2560, 8256, 1.5), true, '33% at DPR 1.5');
  // Just past what the review picture holds (2% enlargement) is enlargement; 1.05 used to let it through.
  assert.equal(needsDetail((2560 / 8256) * 1.02 / (ratio * 1.5), ratio, 2560, 8256, 1.5), true, '2% enlarged needs detail');
  assert.equal(needsDetail((2560 / 8256) * 0.999 / (ratio * 1.5), ratio, 2560, 8256, 1.5), false, 'not enlarged: the review picture');
});

test('canvas: the detail step keeps at least one tile pixel per device pixel, a power of two', () => {
  assert.equal(detailStep(1.5), 1, '100% at DPR 1.5: full size');
  assert.equal(detailStep(1), 1, '1:1 on device pixels: full size');
  assert.equal(detailStep(0.99), 1, 'a hair under 1:1 still needs full size (step 2 would be enlarged 1.98 times)');
  assert.equal(detailStep(0.75), 1, '50% at DPR 1.5');
  assert.equal(detailStep(0.5), 2, '33% at DPR 1.5 (0.5 device px per original px): every other pixel');
  assert.equal(detailStep(0.375), 2, '25% at DPR 1.5');
  assert.equal(detailStep(0.25), 4);
  assert.equal(detailStep(0.2), 4, 'never coarser than the screen: 0.2 × 8 = 1.6 > 1');
  for (const m of [0.07, 0.13, 0.3, 0.49, 0.51, 0.74, 0.9]) {
    const s = detailStep(m);
    assert.ok(m * s <= 1 + 1e-9, `step ${s} at ${m}: at most one device px per tile px (never enlarged)`);
    assert.ok(m * s * 2 > 1, `step ${s} at ${m}: the coarsest such step`);
  }
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(detailStep(bad), 1, `bad input ${bad}: full size`);
  // Between Fit and 100% the tile count stays near 100%'s: a 2250 × 1350 device-px frame at 33% (0.5) with step 2.
  const visible = { x: 0, y: 0, width: 2250 / 0.5, height: 1350 / 0.5 };
  const big = { width: 8256, height: 5504 };
  assert.ok(tileRects(visible, big, TILE * detailStep(0.5), Number.POSITIVE_INFINITY).length <= 24, 'about as many tiles as 100%');
  assert.ok(tileRects(visible, big, TILE, Number.POSITIVE_INFINITY).length > MOST_TILES, 'full-size tiles there would be more than are asked for');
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

test('detail tiles: a change of step asks for every new tile, even one at an old tile\'s origin', () => {
  const big = { width: 8256, height: 5504 };
  const view = { x: 0, y: 0, width: 4096, height: 2048 };
  // 33% on a 1.5 screen: step 2, a 1,024 grid; then 50%: step 1, a 512 grid. A quarter of the new origins match old ones.
  const oldGen = tileGeneration('a', 3, 2), newGen = tileGeneration('a', 3, 1);
  const old = tileRects(view, big, TILE * 2);
  const held = { generation: oldGen, origins: new Set(old.map((r) => `${r.x},${r.y}`)) };
  const next = tileRects(view, big, TILE);
  assert.ok(next.some((r) => held.origins.has(`${r.x},${r.y}`)), 'the grids share origins');
  assert.deepEqual(tilesToAsk(next, held, newGen), next, 'every tile of the new step is asked for');
  // And back from 50% to 33%: every step-2 origin lies on the step-1 grid.
  const held1 = { generation: newGen, origins: new Set(next.map((r) => `${r.x},${r.y}`)) };
  assert.deepEqual(tilesToAsk(old, held1, oldGen), old);
  // A new exact render (seq) at the same step: all asked for again.
  assert.deepEqual(tilesToAsk(next, held1, tileGeneration('a', 4, 1)), next);
  // Same generation: only the tiles not yet held.
  const half = { generation: newGen, origins: new Set(next.slice(0, 3).map((r) => `${r.x},${r.y}`)) };
  assert.deepEqual(tilesToAsk(next, half, newGen), next.slice(3));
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

test('compare: the line is a share of the viewport; at fit it is the same share of a full-width picture, zoomed it follows the pan', () => {
  // Fit, picture as wide as the frame: 30% of the screen is 30% of the picture.
  assert.equal(compareOnPicture(30, 1000, 1000, 1, 0), 30);
  // Fit, a narrower picture (pillarboxed): the middle of the screen is the middle of the picture.
  assert.equal(compareOnPicture(50, 1000, 600, 1, 0), 50);
  // Zoomed 2x and centred: the screen's middle is still the picture's middle, and its left edge is a quarter in.
  assert.equal(compareOnPicture(50, 1000, 1000, 2, 0), 50);
  assert.equal(compareOnPicture(0, 1000, 1000, 2, 0), 25);
  // Panned right by 200 px at 2x: the screen's middle shows a point 10% left of the picture's middle.
  assert.equal(compareOnPicture(50, 1000, 1000, 2, 200), 40);
  // Past the picture's edge it is held at 0 or 100.
  assert.equal(compareOnPicture(0, 1000, 600, 1, 0), 0);
  assert.equal(compareOnPicture(100, 1000, 600, 1, 0), 100);
});
