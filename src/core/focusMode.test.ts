import assert from 'node:assert/strict';
import test from 'node:test';
import { focusModeKey, focusModeShown } from './focusMode.ts';

test('Escape leaves focus mode only when it is on', () => {
  assert.equal(focusModeKey(true, { key: 'Escape' }), 'exit');
  assert.equal(focusModeKey(false, { key: 'Escape' }), null);
});

test('other keys and modified Escape are left to the place', () => {
  assert.equal(focusModeKey(true, { key: 'ArrowRight' }), null);
  assert.equal(focusModeKey(true, { key: 'Escape', ctrlKey: true }), null);
  assert.equal(focusModeKey(true, { key: 'Escape', shiftKey: true }), null);
});

test('an open sheet gets the full layout back', () => {
  assert.equal(focusModeShown(true, false), true);
  assert.equal(focusModeShown(true, true), false);
  assert.equal(focusModeShown(false, false), false);
});
