import assert from 'node:assert/strict';
import test from 'node:test';
import { cullDoneCounts, cullDoneVisible, cullJustFinished, toReviewChanged, type DecidedPhoto } from './cullMoments';

const photos = (decisions: string): DecidedPhoto[] => [...decisions].map((letter, i) => ({
  id: `p${i}`, decision: letter === 'k' ? 'keep' : letter === 'r' ? 'reject' : 'unreviewed',
}));
const person = (...ids: string[]) => new Set(ids);

test('the person deciding the last photo to review finishes the cull', () => {
  assert.equal(cullJustFinished({ before: photos('kru'), after: photos('krr'), decidedByPerson: person('p2'), dismissed: false }), true);
  assert.equal(cullJustFinished({ before: photos('kru'), after: photos('krk'), decidedByPerson: person('p2'), dismissed: false }), true);
});

test('several photos decided at once by the person (a selection) also finish it', () => {
  assert.equal(cullJustFinished({ before: photos('uuu'), after: photos('rrr'), decidedByPerson: person('p0', 'p1', 'p2'), dismissed: false }), true);
});

test('opening a project that is already fully decided never shows the card', () => {
  assert.equal(cullJustFinished({ before: null, after: photos('krr'), decidedByPerson: person(), dismissed: false }), false);
  // Photos arriving as the project loads: nothing was left to review before, so nothing finished.
  assert.equal(cullJustFinished({ before: [], after: photos('krr'), decidedByPerson: person('p0'), dismissed: false }), false);
  assert.equal(cullJustFinished({ before: photos('kr'), after: photos('kk'), decidedByPerson: person('p1'), dismissed: false }), false);
});

test('a decision that was not the person\'s (Auto cull, a shared screen) never shows the card', () => {
  assert.equal(cullJustFinished({ before: photos('uuu'), after: photos('krr'), decidedByPerson: person(), dismissed: false }), false);
  // The person's earlier decision on another photo does not make the last one theirs.
  assert.equal(cullJustFinished({ before: photos('kuu'), after: photos('kkr'), decidedByPerson: person('p0'), dismissed: false }), false);
});

test('removing the last photo to review is not a decision', () => {
  assert.equal(cullJustFinished({ before: photos('kru'), after: photos('kr'), decidedByPerson: person('p2'), dismissed: false }), false);
});

test('photos still to review, an empty project or a dismissed card never show it', () => {
  assert.equal(cullJustFinished({ before: photos('kuu'), after: photos('kru'), decidedByPerson: person('p1'), dismissed: false }), false);
  assert.equal(cullJustFinished({ before: photos('u'), after: [], decidedByPerson: person('p0'), dismissed: false }), false);
  assert.equal(cullJustFinished({ before: photos('ku'), after: photos('kk'), decidedByPerson: person('p1'), dismissed: true }), false);
});

test('the card stays until a photo is to review again (an undo hides it), and a dismissal keeps it hidden', () => {
  const done = { before: photos('ku'), after: photos('kk'), decidedByPerson: person('p1'), dismissed: false };
  assert.equal(cullDoneVisible(false, done), true);
  // A later change that leaves nothing to review (a rating, a thumbnail) keeps it as it was.
  assert.equal(cullDoneVisible(true, { before: photos('kk'), after: photos('kk'), decidedByPerson: person(), dismissed: false }), true);
  assert.equal(cullDoneVisible(false, { before: photos('kk'), after: photos('kk'), decidedByPerson: person(), dismissed: false }), false);
  // Undo puts a photo back to review: the card goes.
  assert.equal(cullDoneVisible(true, { before: photos('kk'), after: photos('ku'), decidedByPerson: person(), dismissed: false }), false);
  // Importing more photos does too.
  assert.equal(cullDoneVisible(true, { before: photos('kk'), after: photos('kku'), decidedByPerson: person(), dismissed: false }), false);
  assert.equal(cullDoneVisible(true, { ...done, dismissed: true }), false);
});

test('it shows at most once per project in a session: reworking a decision does not bring it back', () => {
  // Shown, then an undo hid it: deciding the photo again finishes the cull, but the card stays away.
  const again = { before: photos('ku'), after: photos('kk'), decidedByPerson: person('p1'), dismissed: false, alreadyShown: true };
  assert.equal(cullJustFinished(again), false);
  assert.equal(cullDoneVisible(false, again), false);
  // While it is still showing, a later change that leaves nothing to review keeps it.
  assert.equal(cullDoneVisible(true, { before: photos('kk'), after: photos('kr'), decidedByPerson: person('p1'), dismissed: false, alreadyShown: true }), true);
});

test('the counts say how many photos have a decision, flagged and set aside', () => {
  assert.deepEqual(cullDoneCounts(photos('kkrrr')), { decided: 5, flagged: 2, setAside: 3 });
  assert.deepEqual(cullDoneCounts(photos('rr')), { decided: 2, flagged: 0, setAside: 2 });
  assert.deepEqual(cullDoneCounts([]), { decided: 0, flagged: 0, setAside: 0 });
});

test('the record of the person\'s decisions starts again only when what is left to review changes', () => {
  assert.equal(toReviewChanged(null, photos('u')), true);
  assert.equal(toReviewChanged(photos('ku'), photos('kk')), true);
  assert.equal(toReviewChanged(photos('ku'), photos('ru')), false, 'flagged to set aside leaves the same photos to review');
  assert.equal(toReviewChanged(photos('uk'), photos('ku')), true, 'same number, different photos');
});
