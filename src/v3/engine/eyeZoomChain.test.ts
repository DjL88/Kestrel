import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropMiddle, eyeModelAsk, eyeZoomAim, zoomSubjectBox, zoomTargetOf, type ModelEyeAnswer } from './eyeZoomChain';
import type { V3AutoResult, V3Box, V3Found } from '../contract';

// Owner, 1 Dec 2026: a confident eye from the animal eyes pack inside the subject's box or outline; else the camera's
// focus area; else the middle of the crop, or of the picture. A bird falls straight through to the focus area.

const deer: V3Box = { x: 0.4, y: 0.3, w: 0.2, h: 0.4 };
const af: V3Box = { x: 0.7, y: 0.7, w: 0.04, h: 0.04 };
const found = (kind: string | null, box: V3Box | null = deer): Pick<V3Found, 'subject' | 'kind'> =>
  ({ kind, subject: box ? { box, source: 'detector', confidence: 'medium' } : null });
const eye = (x: number, y: number): ModelEyeAnswer => ({ kind: 'eye', x, y, score: 1.2 });
const near = (p: { x: number; y: number }) => ({ ...p, x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 });

test('zoom to eye: a confident model eye inside the subject box is centred on, and nothing else is said', () => {
  const ask = eyeModelAsk(null, found('mammal'), af, 1.5);
  assert.deepEqual(ask, { region: deer });
  assert.deepEqual(eyeZoomAim(ask, eye(0.45, 0.35), af, null), { x: 0.45, y: 0.35, on: 'eye', why: null });
});

test('zoom to eye: no confident eye goes to the focus area, then the middle of the crop, then of the picture', () => {
  const ask = eyeModelAsk(null, found('mammal'), af, 1.5);
  assert.deepEqual(near(eyeZoomAim(ask, { kind: 'none' }, af, null)), { x: 0.72, y: 0.72, on: 'focus', why: 'noEye' });
  assert.deepEqual(eyeZoomAim(ask, { kind: 'none' }, null, { x: 0.3, y: 0.6 }), { x: 0.3, y: 0.6, on: 'cropMiddle', why: 'noEye' });
  assert.deepEqual(eyeZoomAim(ask, { kind: 'none' }, null, null), { x: 0.5, y: 0.5, on: 'middle', why: 'noEye' });
});

test('zoom to eye: an eye outside the subject box, or off the picture, is never used', () => {
  const ask = eyeModelAsk(null, found('mammal'), af, 1.5);
  assert.equal(eyeZoomAim(ask, eye(0.9, 0.1), af, null).on, 'focus');
  assert.equal(eyeZoomAim(ask, eye(Number.NaN, 0.4), null, null).on, 'middle');
  assert.equal(eyeZoomAim(ask, eye(0.45, 1.2), null, null).why, 'noEye');
});

test('zoom to eye: a bird never goes to the eye model; it falls through to the focus area, then the middle', () => {
  const ask = eyeModelAsk(null, found('bird'), af, 1.5);
  assert.deepEqual(ask, { skip: 'bird' });
  assert.deepEqual(near(eyeZoomAim(ask, null, af, null)), { x: 0.72, y: 0.72, on: 'focus', why: 'bird' });
  assert.deepEqual(eyeZoomAim(ask, null, null, null), { x: 0.5, y: 0.5, on: 'middle', why: 'bird' });
  // Even a stray eye answer is not used for a bird.
  assert.equal(eyeZoomAim(ask, eye(0.45, 0.35), af, null).on, 'focus');
});

test('zoom to eye: an aircraft or a landscape says the pack covers mammals only', () => {
  assert.deepEqual(eyeModelAsk(null, found('aircraft'), af, 1.5), { skip: 'notMammal' });
  assert.equal(eyeZoomAim({ skip: 'notMammal' }, null, null, null).why, 'notMammal');
});

test('zoom to eye: without the pack on this device it says so, then uses the focus area or the middle', () => {
  const ask = eyeModelAsk(null, found(null), af, 1.5);
  assert.ok('region' in ask, 'an unknown kind is asked');
  assert.deepEqual(near(eyeZoomAim(ask, { kind: 'noPack' }, af, null)), { x: 0.72, y: 0.72, on: 'focus', why: 'noPack' });
  assert.deepEqual(eyeZoomAim(ask, { kind: 'noPack' }, null, null), { x: 0.5, y: 0.5, on: 'middle', why: 'noPack' });
  // No answer yet (the pack has not looked): no reason is claimed (owner, 2 Dec 2026: the label names what is known).
  assert.deepEqual(eyeZoomAim(ask, null, null, null), { x: 0.5, y: 0.5, on: 'middle', why: null });
});

test('zoom to eye: the model looks in the subject box (outline first), else round the AF point; with neither it does not look', () => {
  const outlined = { subject: { box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, method: 'subject-outline', confidence: 'high', coverage: 0.1 } } as unknown as Pick<V3AutoResult, 'subject'>;
  assert.deepEqual(eyeModelAsk(outlined, found('mammal'), af, 1.5), { region: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } });
  const aroundAf = eyeModelAsk(null, found('mammal', null), af, 1.5);
  assert.ok('region' in aroundAf && aroundAf.region.w > af.w && aroundAf.region.x < af.x, 'the AF box grown');
  assert.deepEqual(eyeModelAsk(null, found('mammal', null), null, 1.5), { skip: 'noSubject' });
  assert.equal(eyeZoomAim({ skip: 'noSubject' }, null, af, null).why, 'noSubject');
});

test('zoom to eye: the middle of a crop is the crop box centre; turned or tilted crops, or none, use the picture', () => {
  const framing = { ratio: 1, turns: 0, straighten: 0, x: 0.3, y: 0.5, size: 0.5 };
  const middle = cropMiddle(framing, 3000, 2000)!;
  assert.deepEqual(near(middle), { x: 0.3, y: 0.5 });
  assert.equal(cropMiddle({ ...framing, turns: 1 }, 3000, 2000), null);
  assert.equal(cropMiddle({ ...framing, straighten: 3 }, 3000, 2000), null);
  assert.equal(cropMiddle({ ratio: null, turns: 0, straighten: 0, x: 0.5, y: 0.5 }, 3000, 2000), null, 'the whole picture is not a crop');
  assert.equal(cropMiddle(null, 3000, 2000), null);
  // A crop pushed against the edge is clamped there, and its centre is where it really is.
  assert.deepEqual(near(cropMiddle({ ...framing, x: 0.05 }, 3000, 2000)!), { x: 0.167, y: 0.5 });
});

// Owner, 2 Dec 2026: the button names what it will do for this photo, in the order eye, focus, subject, centre; never
// "Zoom to eye" unless an eye is known.
test('zoom target: eye, then the focus area, then a sure subject, then the centre, and the press goes where it says', () => {
  const ask = eyeModelAsk(null, found('mammal'), af, 1.5);
  const subject = zoomSubjectBox(null, found('mammal'));
  assert.deepEqual(subject, deer, 'a detector\'s box is a sure subject');
  const eyeAim = eyeZoomAim(ask, eye(0.45, 0.35), af, null, subject);
  assert.equal(zoomTargetOf(eyeAim), 'eye');
  const focusAim = eyeZoomAim(ask, { kind: 'none' }, af, null, subject);
  assert.equal(zoomTargetOf(focusAim), 'focus');
  const subjectAim = eyeZoomAim(ask, { kind: 'none' }, null, null, subject);
  assert.deepEqual(near(subjectAim), { x: 0.5, y: 0.5, on: 'subject', why: 'noEye' });
  assert.equal(zoomTargetOf(subjectAim), 'subject');
  assert.equal(zoomTargetOf(eyeZoomAim(ask, { kind: 'none' }, null, { x: 0.3, y: 0.6 }, null)), 'centre', 'the middle of the crop is the centre');
  assert.equal(zoomTargetOf(eyeZoomAim(ask, { kind: 'none' }, null, null, null)), 'centre');
});

test('zoom target: never "eye" before the pack has looked, nor on a bird; no reason is claimed before it looks', () => {
  const ask = eyeModelAsk(null, found('mammal'), af, 1.5);
  const before = eyeZoomAim(ask, null, af, null, deer);
  assert.equal(zoomTargetOf(before), 'focus');
  assert.equal(before.why, null, 'not looked yet: no "no eye found" and no "pack missing"');
  const bird = eyeModelAsk(null, found('bird'), null, 1.5);
  assert.equal(zoomTargetOf(eyeZoomAim(bird, null, null, null, zoomSubjectBox(null, found('bird')))), 'subject');
});

test('zoom target: only a sure subject counts; an unsure one, or the AF point alone, is not "Zoom to subject"', () => {
  const unsure = { kind: 'bird', subject: { box: deer, source: 'detector', confidence: 'low' } } as Pick<V3Found, 'subject' | 'kind'>;
  assert.equal(zoomSubjectBox(null, unsure), null);
  assert.equal(zoomSubjectBox(null, null), null);
  const outline = { subject: { method: 'subject-outline', confidence: 'medium', box: deer } } as unknown as Pick<V3AutoResult, 'subject'>;
  assert.deepEqual(zoomSubjectBox(outline, null), deer);
});
