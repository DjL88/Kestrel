import assert from 'node:assert/strict';
import test from 'node:test';
import { COMPANION_AREA, INSTAGRAM_MARGIN, instagramLongestEdge, planInstagram, subjectKindOf, subjectsToHold, type SeenSubject } from './instagramReady';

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
  assert.equal(round?.tallerThanInstagram, false);
});

test('a tall subject in an upright camera frame is never cut to 4:5: the picture goes whole and says Instagram will trim it', () => {
  // An upright 2:3 frame, a perched bird from 6% to 94% of its height. The largest 4:5 frame is 83% of the height.
  const perched = { x0: 0.3, y0: 0.06, x1: 0.7, y1: 0.94 };
  const plan = planInstagram({ width: 4000, height: 6000, subject: perched });
  assert.equal(plan?.shape, 'whole');
  assert.equal(plan?.reason, 'subject-whole');
  assert.equal(plan?.rect, null);
  assert.equal(plan?.tallerThanInstagram, true);
  assert.equal(plan?.widerThanInstagram, false);
  assert.deepEqual([plan?.width, plan?.height], [1080, 1620]);
  assert.equal(instagramLongestEdge(plan!), 1620);
  // A whole picture inside Instagram's limits says neither.
  const inside = planInstagram({ width: W, height: H });
  assert.equal(inside?.tallerThanInstagram, false);
  assert.equal(inside?.widerThanInstagram, false);
});

const seen = (x0: number, y0: number, x1: number, y1: number, score = 0.8, kind: SeenSubject['kind'] = 'animal'): SeenSubject => ({ box: { x0, y0, x1, y1 }, score, kind });

test('two birds are framed together; a small bird far behind does not widen the frame', () => {
  const near = seen(0.2, 0.4, 0.4, 0.6);
  const mate = seen(0.5, 0.42, 0.66, 0.58);
  assert.deepEqual(subjectsToHold([near, mate]), { x0: 0.2, y0: 0.4, x1: 0.66, y1: 0.6 });
  // Under a fifth of the main bird's area: background.
  const speck = seen(0.9, 0.05, 0.95, 0.1);
  assert.ok((0.05 * 0.05) / (0.2 * 0.2) < COMPANION_AREA);
  assert.deepEqual(subjectsToHold([near, speck]), near.box);
  // A companion the detector is less sure of is still taken in: that only widens the frame.
  assert.deepEqual(subjectsToHold([near, { ...mate, score: 0.35 }]), { x0: 0.2, y0: 0.4, x1: 0.66, y1: 0.6 });
  assert.deepEqual(subjectsToHold([near, { ...mate, score: 0.2 }]), near.box);
});

test('the main subject must be the first find and a confident one, or nothing is guessed', () => {
  assert.equal(subjectsToHold([]), null);
  // A big unsure find ranks first: the smaller confident one behind it is not framed instead.
  assert.equal(subjectsToHold([seen(0.1, 0.1, 0.9, 0.9, 0.4), seen(0.4, 0.4, 0.6, 0.6, 0.9)]), null);
  assert.equal(subjectsToHold([seen(0.1, 0.1, 0.9, 0.9, Number.NaN)]), null);
  // A box that is not inside the picture is no subject.
  assert.equal(subjectsToHold([seen(-0.1, 0.1, 0.5, 0.5)]), null);
  assert.deepEqual(subjectsToHold([seen(0.3, 0.3, 0.5, 0.5), seen(0.2, 0.2, 1.4, 0.9)]), { x0: 0.3, y0: 0.3, x1: 0.5, y1: 0.5 });
});

test('a thing of another kind joins only when it lies on the main subject', () => {
  const horse = seen(0.3, 0.4, 0.7, 0.9, 0.9, 'animal');
  const rider = seen(0.42, 0.2, 0.58, 0.6, 0.8, 'person');
  assert.deepEqual(subjectsToHold([horse, rider]), { x0: 0.3, y0: 0.2, x1: 0.7, y1: 0.9 });
  // A car parked well away from a person is not part of the portrait.
  const person = seen(0.1, 0.2, 0.3, 0.9, 0.9, 'person');
  const car = seen(0.6, 0.5, 0.95, 0.8, 0.9, 'vehicle');
  assert.deepEqual(subjectsToHold([person, car]), person.box);
  // The joined box feeds the plan: two aircraft in formation across the frame keep the whole picture.
  const lead = seen(0.08, 0.3, 0.45, 0.5, 0.9, 'vehicle');
  const wing = seen(0.55, 0.45, 0.92, 0.65, 0.85, 'vehicle');
  const both = subjectsToHold([lead, wing]);
  assert.equal(planInstagram({ width: W, height: H, subject: both })?.shape, 'whole');
  // Framed round the lead alone, the wingman would have been cut out of a 4:5 frame.
  assert.equal(planInstagram({ width: W, height: H, subject: lead.box })?.shape, 'portrait');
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

test('people, vehicles and animals are subjects; furniture and food are not', () => {
  assert.equal(subjectKindOf(0), 'person');
  assert.deepEqual([1, 4, 8].map(subjectKindOf), ['vehicle', 'vehicle', 'vehicle']); // bicycle, aeroplane, boat
  assert.deepEqual([14, 16, 23].map(subjectKindOf), ['animal', 'animal', 'animal']); // bird, dog, giraffe
  for (const other of [9, 13, 24, 56, 79, -1, 1.5, Number.NaN]) assert.equal(subjectKindOf(other), null, `class ${other}`);
});
