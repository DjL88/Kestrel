import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carryOnReviewingId, projectProgress } from './projectProgress';
import { DEFAULT_EDIT } from './photoEdits';
import { DEFAULT_FRAMING } from './photoFraming';
import type { PhotoFrame } from './types';

type Frame = Pick<PhotoFrame, 'removedAt' | 'decision' | 'edit' | 'framing'>;
const frame = (patch: Partial<Frame> = {}): Frame => ({ decision: 'unreviewed', ...patch });

test('counts what is left to review and what is edited, over the photos still in the project', () => {
  const progress = projectProgress([
    frame(),
    frame({ decision: 'keep' }),
    frame({ decision: 'reject' }),
    frame({ decision: 'unreviewed', removedAt: 10 }),
    frame({ decision: 'keep', edit: { ...DEFAULT_EDIT, exposure: 0.5 } }),
    frame({ edit: { ...DEFAULT_EDIT, exposure: 0.5 }, removedAt: 3 }),
  ]);
  assert.deepEqual(progress, { all: 4, toReview: 1, edited: 1 });
});

test('a neutral edit is not counted as edited; a crop is', () => {
  const progress = projectProgress([
    frame({ edit: { ...DEFAULT_EDIT } }),
    frame({ framing: { ...DEFAULT_FRAMING, size: 0.8 } }),
    frame({ framing: { ...DEFAULT_FRAMING } }),
  ]);
  assert.equal(progress.edited, 1);
});

test('a virtual copy counts as its own photo, as the project list photo count does', () => {
  const original = frame({ decision: 'keep' });
  const copy = frame();
  assert.deepEqual(projectProgress([original, copy]), { all: 2, toReview: 1, edited: 0 });
});

test('an empty project has nothing to review', () => {
  assert.deepEqual(projectProgress([]), { all: 0, toReview: 0, edited: 0 });
});

const shown = [
  { id: 'a', decision: 'keep' },
  { id: 'b', decision: 'unreviewed' },
  { id: 'c', decision: 'reject' },
  { id: 'd', decision: 'unreviewed' },
];

test('carry on reviewing stays on the open photo while it still has no decision', () => {
  assert.equal(carryOnReviewingId(shown, 'd'), 'd');
});

test('carry on reviewing moves on to the next photo still to review after the open one', () => {
  assert.equal(carryOnReviewingId(shown, 'c'), 'd');
  assert.equal(carryOnReviewingId(shown, 'a'), 'b');
});

test('with none after it, carry on reviewing goes to the first one still to review before it', () => {
  assert.equal(carryOnReviewingId([...shown, { id: 'e', decision: 'keep' }], 'e'), 'b');
});

test('with no photo open, or one no longer shown, it goes to the first photo still to review', () => {
  assert.equal(carryOnReviewingId(shown, null), 'b');
  assert.equal(carryOnReviewingId(shown, 'gone'), 'b');
});

test('with nothing left to review, the photo they had open stays: nothing is guessed', () => {
  const decided = [{ id: 'a', decision: 'keep' }, { id: 'b', decision: 'reject' }];
  assert.equal(carryOnReviewingId(decided, 'b'), 'b');
  assert.equal(carryOnReviewingId(decided, null), null);
  assert.equal(carryOnReviewingId([], 'x'), 'x');
});
