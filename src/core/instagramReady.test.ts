import assert from 'node:assert/strict';
import test from 'node:test';
import { INSTAGRAM_MARGIN, instagramLongestEdge, planInstagram } from './instagramReady';

const W = 6000, H = 4000; // a 3:2 landscape frame
const shapeOf = (rect: { x0: number; y0: number; x1: number; y1: number }, w = W, h = H) => ((rect.x1 - rect.x0) * w) / ((rect.y1 - rect.y0) * h);
const holds = (rect: { x0: number; y0: number; x1: number; y1: number }, box: { x0: number; y0: number; x1: number; y1: number }) =>
  rect.x0 <= box.x0 + 1e-9 && rect.y0 <= box.y0 + 1e-9 && rect.x1 >= box.x1 - 1e-9 && rect.y1 >= box.y1 - 1e-9;

test('a small subject in a landscape photo is framed 4:5 at 1080 x 1350, inside the picture and never cut', () => {
  const bird = { x0: 0.55, y0: 0.35, x1: 0.72, y1: 0.6 };
  const plan = planInstagram({ width: W, height: H, subject: bird });
  assert.ok(plan);
  assert.equal(plan.shape, 'portrait');
  assert.equal(plan.reason, 'subject-portrait');
  assert.deepEqual([plan.width, plan.height], [1080, 1350]);
  assert.ok(plan.rect);
  assert.ok(Math.abs(shapeOf(plan.rect) - 0.8) < 1e-6, 'the frame is 4:5 in pixels');
  assert.ok(holds(plan.rect, bird), 'the whole subject is inside');
  assert.ok(plan.rect.x0 >= 0 && plan.rect.y0 >= 0 && plan.rect.x1 <= 1 + 1e-9 && plan.rect.y1 <= 1 + 1e-9);
  assert.equal(plan.widerThanInstagram, false);
});

test('a subject too wide for 4:5 gets a square, and one too wide for a square keeps the whole picture', () => {
  const square = planInstagram({ width: W, height: H, subject: { x0: 0.25, y0: 0.3, x1: 0.75, y1: 0.7 } });
  assert.equal(square?.shape, 'square');
  assert.deepEqual([square?.width, square?.height], [1080, 1080]);
  assert.ok(square?.rect && Math.abs(shapeOf(square.rect) - 1) < 1e-6);
  assert.ok(square?.rect && holds(square.rect, { x0: 0.25, y0: 0.3, x1: 0.75, y1: 0.7 }));

  const jet = planInstagram({ width: W, height: H, subject: { x0: 0.1, y0: 0.35, x1: 0.9, y1: 0.65 } });
  assert.equal(jet?.shape, 'whole');
  assert.equal(jet?.reason, 'subject-whole');
  assert.equal(jet?.rect, null);
  assert.deepEqual([jet?.width, jet?.height], [1080, 720]);
});

test('with no subject nothing is guessed: the whole picture is kept at 1080 wide', () => {
  const plan = planInstagram({ width: W, height: H });
  assert.equal(plan?.shape, 'whole');
  assert.equal(plan?.reason, 'no-subject');
  assert.deepEqual([plan?.width, plan?.height], [1080, 720]);
  assert.equal(instagramLongestEdge(plan!), 1080);
  // A malformed box is no subject, not a guess.
  assert.equal(planInstagram({ width: W, height: H, subject: { x0: 0.5, y0: 0.5, x1: 0.4, y1: 0.6 } })?.reason, 'no-subject');
  assert.equal(planInstagram({ width: W, height: H, subject: { x0: Number.NaN, y0: 0, x1: 1, y1: 1 } })?.reason, 'no-subject');
});

test('a 3:4 or 4:5 picture is kept whole, and its longest side is its height', () => {
  const threeFour = planInstagram({ width: 3000, height: 4000 });
  assert.equal(threeFour?.shape, 'whole');
  assert.deepEqual([threeFour?.width, threeFour?.height], [1080, 1440]);
  assert.equal(instagramLongestEdge(threeFour!), 1440);
  const fourFive = planInstagram({ width: 4000, height: 5000 });
  assert.deepEqual([fourFive?.width, fourFive?.height], [1080, 1350]);
});

test('a picture taller than Instagram shows is framed 4:5: from the middle, or round the subject when one is known', () => {
  const middle = planInstagram({ width: 4000, height: 6000 });
  assert.equal(middle?.shape, 'portrait');
  assert.equal(middle?.reason, 'too-tall');
  assert.equal(middle?.rect, null);
  const low = { x0: 0.3, y0: 0.7, x1: 0.6, y1: 0.9 };
  const round = planInstagram({ width: 4000, height: 6000, subject: low });
  assert.equal(round?.reason, 'subject-portrait');
  assert.ok(round?.rect && holds(round.rect, low));
  assert.ok(round?.rect && Math.abs(shapeOf(round.rect, 4000, 6000) - 0.8) < 1e-6);
});

test('a panorama is kept whole and says Instagram will trim it', () => {
  const plan = planInstagram({ width: 9000, height: 3000 });
  assert.equal(plan?.shape, 'whole');
  assert.equal(plan?.widerThanInstagram, true);
  assert.deepEqual([plan?.width, plan?.height], [1080, 360]);
});

test('a subject against the edge keeps as much margin as the picture allows and stays whole', () => {
  // Near the left edge: the crop suggestion refuses a corner-jammed frame, so the largest 4:5 frame is used instead.
  const edge = { x0: 0.01, y0: 0.4, x1: 0.2, y1: 0.62 };
  const plan = planInstagram({ width: W, height: H, subject: edge });
  assert.equal(plan?.shape, 'portrait');
  assert.ok(plan?.rect && holds(plan.rect, edge));
  assert.ok(plan!.rect!.x0 >= 0);
  assert.ok(INSTAGRAM_MARGIN > 0.03, 'the margin covers the grid trim of a 4:5 post (3.1% each side)');
});

test('a picture with no usable size gives no plan', () => {
  assert.equal(planInstagram({ width: 0, height: H }), null);
  assert.equal(planInstagram({ width: W, height: Number.NaN }), null);
});
