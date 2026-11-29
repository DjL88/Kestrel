import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carryOnReviewingId, progressParts, projectProgress, shownFrames } from './projectProgress';
import { DEFAULT_EDIT } from './photoEdits';
import { DEFAULT_FRAMING } from './photoFraming';
import type { PhotoFrame } from './types';

let seq = 0;
/** A photo with just what the counts read; each gets its own file name, so none pair up unless asked. */
const frame = (patch: Partial<PhotoFrame> = {}): PhotoFrame => {
  seq += 1;
  return { id: `f${seq}`, filename: `IMG_${seq}.jpg`, sourcePath: `/shoot/IMG_${seq}.jpg`, decision: 'unreviewed', isDemo: false, ...patch } as PhotoFrame;
};
/** One shot written as both a RAW and a JPEG: the JPEG is not shown as a photo of its own. */
const pair = (raw: Partial<PhotoFrame>, jpeg: Partial<PhotoFrame>): PhotoFrame[] => [
  frame({ filename: 'DSC_0100.NEF', sourcePath: '/shoot/DSC_0100.NEF', ...raw }),
  frame({ filename: 'DSC_0100.JPG', sourcePath: '/shoot/DSC_0100.JPG', ...jpeg }),
];

test('counts what is left to review and what is edited, over the photos still in the project', () => {
  const progress = projectProgress([
    frame(),
    frame({ decision: 'keep' }),
    frame({ decision: 'reject' }),
    frame({ decision: 'unreviewed', removedAt: 10 }),
    frame({ decision: 'keep', edit: { ...DEFAULT_EDIT, exposure: 0.5 } }),
    frame({ edit: { ...DEFAULT_EDIT, exposure: 0.5 }, removedAt: 3 }),
  ]);
  assert.deepEqual(progress, { shown: 4, toReview: 1, edited: 1 });
});

test('a neutral edit is not counted as edited; a crop is', () => {
  const progress = projectProgress([
    frame({ edit: { ...DEFAULT_EDIT } }),
    frame({ framing: { ...DEFAULT_FRAMING, size: 0.8 } }),
    frame({ framing: { ...DEFAULT_FRAMING } }),
  ]);
  assert.equal(progress.edited, 1);
});

test('a virtual copy counts as its own photo, as the photo grid shows it', () => {
  const original = frame({ decision: 'keep' });
  const copy = frame({ filename: original.filename, sourcePath: original.sourcePath, virtualCopy: { originalFrameId: original.id, number: 1 } });
  assert.deepEqual(projectProgress([original, copy]), { shown: 2, toReview: 1, edited: 0 });
});

test('a RAW+JPEG pair counts once, by its RAW: a hidden JPEG left without a decision is not "to review"', () => {
  assert.deepEqual(projectProgress(pair({ decision: 'keep' }, { decision: 'unreviewed' })), { shown: 1, toReview: 0, edited: 0 });
  assert.deepEqual(projectProgress(pair({}, {})), { shown: 1, toReview: 1, edited: 0 });
  const twenty = Array.from({ length: 20 }, (_, i) => [
    frame({ filename: `A_${i}.CR3`, sourcePath: `/s/A_${i}.CR3` }),
    frame({ filename: `A_${i}.jpg`, sourcePath: `/s/A_${i}.jpg` }),
  ]).flat();
  assert.equal(projectProgress(twenty).toReview, 20, 'twenty undecided pairs are twenty photos to review, as the grid says');
});

test('shown photos leave out removed ones and the JPEG half of a pair, in shoot order', () => {
  const [raw, jpeg] = pair({}, {});
  const loose = frame();
  const gone = frame({ removedAt: 1 });
  assert.deepEqual(shownFrames([raw, gone, jpeg, loose]).map((f) => f.id), [raw.id, loose.id]);
});

test('an empty project has nothing to review', () => {
  assert.deepEqual(projectProgress([]), { shown: 0, toReview: 0, edited: 0 });
});

test('the project list says the number to review, or "all decided", then the number edited when there are any', () => {
  assert.deepEqual(progressParts({ shown: 5, toReview: 2, edited: 0 }), [{ kind: 'toReview', count: 2 }]);
  assert.deepEqual(progressParts({ shown: 5, toReview: 0, edited: 0 }), [{ kind: 'allDecided' }]);
  assert.deepEqual(progressParts({ shown: 5, toReview: 0, edited: 3 }), [{ kind: 'allDecided' }, { kind: 'edited', count: 3 }]);
  assert.deepEqual(progressParts({ shown: 5, toReview: 1, edited: 1 }), [{ kind: 'toReview', count: 1 }, { kind: 'edited', count: 1 }]);
});

test('a project with no photos, or no progress known, says nothing (never "all decided")', () => {
  assert.equal(progressParts({ shown: 0, toReview: 0, edited: 0 }), null);
  assert.equal(progressParts(null), null);
  assert.equal(progressParts(undefined), null);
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

test('a hidden JPEG never becomes the photo carry on reviewing opens on', () => {
  const frames = [...pair({ decision: 'keep' }, { decision: 'unreviewed' }), frame({ decision: 'keep' })];
  const view = shownFrames(frames);
  assert.equal(carryOnReviewingId(view, frames[0].id), frames[0].id, 'nothing shown is left: the open photo stays');
});
