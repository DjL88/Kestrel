import assert from 'node:assert/strict';
import { test } from 'node:test';
import { photoStepTarget } from './photoStep';

const shown = [
  { id: '1', decision: 'unreviewed' },
  { id: '2', decision: 'keep' },
  { id: '3', decision: 'reject' },
  { id: '4', decision: 'unreviewed' },
  { id: '5', decision: 'keep' },
];

test('a plain step moves to the neighbour whatever its decision, and stops at either end', () => {
  assert.deepEqual(photoStepTarget(shown, '1', 1), { kind: 'move', photo: shown[1] });
  assert.deepEqual(photoStepTarget(shown, '2', -1), { kind: 'move', photo: shown[0] });
  assert.deepEqual(photoStepTarget(shown, '5', 1), { kind: 'stay' });
  assert.deepEqual(photoStepTarget(shown, '1', -1), { kind: 'stay' });
});

test('a plain step from a photo not shown starts at the first (or, going back, the last) photo', () => {
  assert.deepEqual(photoStepTarget(shown, 'gone', 1), { kind: 'move', photo: shown[0] });
  assert.deepEqual(photoStepTarget(shown, null, -1), { kind: 'move', photo: shown[4] });
  assert.deepEqual(photoStepTarget([], '1', 1), { kind: 'stay' });
});

test('"still to review" skips photos already flagged or set aside', () => {
  assert.deepEqual(photoStepTarget(shown, '1', 1, 'to-review'), { kind: 'move', photo: shown[3] });
  assert.deepEqual(photoStepTarget(shown, '4', -1, 'to-review'), { kind: 'move', photo: shown[0] });
});

test('"still to review" with none left ahead stays and says so; it never wraps round to the start', () => {
  assert.deepEqual(photoStepTarget(shown, '4', 1, 'to-review'), { kind: 'none-to-review' });
  assert.deepEqual(photoStepTarget(shown, '5', 1, 'to-review'), { kind: 'none-to-review' });
  assert.deepEqual(photoStepTarget([], '1', 1, 'to-review'), { kind: 'stay' });
});

test('"still to review" from a photo just decided moves on from where it is, not from the start', () => {
  // The photo just flagged can still read as to review in a list drawn before the decision: it is never chosen again.
  const stale = shown.map((photo) => (photo.id === '1' ? { ...photo, decision: 'unreviewed' } : photo));
  assert.deepEqual(photoStepTarget(stale, '1', 1, 'to-review'), { kind: 'move', photo: stale[3] });
});
