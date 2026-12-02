/** Round 2 (owner feedback, 30 Nov): the photo menu stays in the window, Carry on names the shoot. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commonValue, menuPosition, starsFor } from './ChooseMenu';
import { carryOnName } from './projects';

test('the photo menu opens at the pointer and is kept inside the window', () => {
  const view = { width: 1000, height: 700 };
  assert.deepEqual(menuPosition({ x: 100, y: 120 }, { width: 200, height: 240 }, view), { left: 100, top: 120 });
  assert.deepEqual(menuPosition({ x: 950, y: 650 }, { width: 200, height: 240 }, view), { left: 792, top: 452 });
  assert.deepEqual(menuPosition({ x: -5, y: -5 }, { width: 200, height: 240 }, view), { left: 8, top: 8 });
});

test('Carry on names the shoot: its project, else the first photo', () => {
  assert.equal(carryOnName({ title: 'Puffins, Skomer' }, { name: 'DSC_0001.NEF' }), 'Puffins, Skomer');
  assert.equal(carryOnName({ title: '  ' }, { name: 'DSC_0001.NEF' }), 'DSC_0001.NEF');
  assert.equal(carryOnName(null, null), '');
});

test('the Edit button counts picks in plain English: "Edit 1 pick", "Edit 3 picks" (never "Edit 1 picks")', async () => {
  const { editPicksLabel } = await import('./text');
  assert.equal(editPicksLabel(1), 'Edit 1 pick');
  assert.equal(editPicksLabel(3), 'Edit 3 picks');
  assert.equal(editPicksLabel(1200), 'Edit 1,200 picks');
  // The browser specs press /^Edit N picks?\b/: both forms still match.
  assert.match(editPicksLabel(1), /^Edit 1 picks?\b/);
  assert.match(editPicksLabel(3), /^Edit 3 picks?\b/);
});

test('Choose menu stars: a press gives that many; the photo\'s own top star again removes them', () => {
  assert.equal(starsFor(3, 0), 3);
  assert.equal(starsFor(5, 3), 5);
  assert.equal(starsFor(1, 4), 1);
  assert.equal(starsFor(3, 3), 0);
});

test('"Edit this next" is offered only on a pick still waiting, and only while Edit has a queue (left out, not greyed out)', async () => {
  const { offersEditNext } = await import('./ChooseMenu');
  const pick = (status: string, picked = true) => ({ picked, edit: { status } }) as unknown as Parameters<typeof offersEditNext>[0];
  assert.equal(offersEditNext(pick('queued'), true), true);
  assert.equal(offersEditNext(pick('none'), true), true);
  assert.equal(offersEditNext(pick('failed'), true), true);
  assert.equal(offersEditNext(pick('none'), false), false, 'no queue: nothing to jump');
  assert.equal(offersEditNext(pick('ready'), true), false, 'already done');
  assert.equal(offersEditNext(pick('editing'), true), false, 'already under way');
  assert.equal(offersEditNext(pick('queued', false), true), false, 'not a pick');
});

test('Choose menu, several photos: a decision or star count is shown only when every ticked photo has the same one', () => {
  assert.equal(commonValue(['keep', 'keep', 'keep']), 'keep');
  assert.equal(commonValue(['keep', null, 'keep']), undefined);
  assert.equal(commonValue([null, null]), null);
  assert.equal(commonValue([3, 3]), 3);
  assert.equal(commonValue([]), undefined);
});
