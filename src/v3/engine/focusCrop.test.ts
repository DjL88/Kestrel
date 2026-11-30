import assert from 'node:assert/strict';
import test from 'node:test';
import { planFocusCrop } from './focusCrop';

test('the 100% crop centres on the AF point first, then the subject, then the middle', () => {
  const af = planFocusCrop(6000, 4000, { x: 0.7, y: 0.4, w: 0.02, h: 0.03 }, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 800);
  assert.equal(af.centredOn, 'focus-point');
  assert.deepEqual(af.rect, { x: 3860, y: 1260, width: 800, height: 800 });
  const subject = planFocusCrop(6000, 4000, null, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 800);
  assert.equal(subject.centredOn, 'subject');
  assert.deepEqual(subject.rect, { x: 800, y: 400, width: 800, height: 800 });
  const middle = planFocusCrop(6000, 4000, { x: 2, y: 0, w: 1, h: 1 }, null, 800);
  assert.equal(middle.centredOn, 'centre', 'an implausible AF box is not trusted');
  assert.deepEqual(middle.rect, { x: 2600, y: 1600, width: 800, height: 800 });
});

test('the crop stays inside the preview and is never enlarged', () => {
  const corner = planFocusCrop(3000, 2000, { x: 0.99, y: 0.99, w: 0.01, h: 0.01 }, null, 768);
  assert.deepEqual(corner.rect, { x: 2232, y: 1232, width: 768, height: 768 });
  const small = planFocusCrop(500, 300, null, null, 768);
  assert.deepEqual(small.rect, { x: 0, y: 0, width: 500, height: 300 });
  assert.deepEqual(small.box, { x: 0, y: 0, w: 1, h: 1 });
});

test('a requested centre (the burst compare) wins and says so; a bad one falls back', () => {
  const asked = planFocusCrop(6000, 4000, { x: 0.7, y: 0.4, w: 0.02, h: 0.03 }, null, 800, { x: 0.25, y: 0.5 });
  assert.equal(asked.centredOn, 'requested');
  assert.deepEqual(asked.rect, { x: 1100, y: 1600, width: 800, height: 800 });
  const bad = planFocusCrop(6000, 4000, { x: 0.7, y: 0.4, w: 0.02, h: 0.03 }, null, 800, { x: Number.NaN, y: 2 });
  assert.equal(bad.centredOn, 'focus-point');
});
