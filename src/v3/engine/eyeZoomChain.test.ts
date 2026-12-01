import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropMiddle, eyeModelAsk, eyeZoomAim, type ModelEyeAnswer } from './eyeZoomChain';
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
  assert.deepEqual(eyeZoomAim(ask, null, null, null), { x: 0.5, y: 0.5, on: 'middle', why: 'noPack' });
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
