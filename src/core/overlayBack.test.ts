import assert from 'node:assert/strict';
import test from 'node:test';
import { OverlayBack, historyEntriesFor } from './overlayBack';

test('an opening dialog adds one history entry and Back asks that dialog to close', () => {
  const back = new OverlayBack<string>();
  assert.deepEqual(back.sync(['settings']), { push: 1, pop: 0 });
  assert.deepEqual(back.sync(['settings']), { push: 0, pop: 0 }, 'no new entry while it stays open');
  assert.equal(back.back(), 'settings');
  assert.deepEqual(back.sync([]), { push: 0, pop: 0 }, 'Back already removed the entry, so nothing is dropped again');
  assert.equal(back.back(), null, 'with nothing open Back is left to the app (it leaves)');
});

test('a dialog closed by its own button gives its entry back', () => {
  const back = new OverlayBack<string>();
  back.sync(['export']);
  assert.deepEqual(back.sync([]), { push: 0, pop: 1 });
  assert.equal(back.back(), null);
});

test('stacked dialogs close one at a time, topmost first', () => {
  const back = new OverlayBack<string>();
  assert.deepEqual(back.sync(['settings', 'keyboard']), { push: 2, pop: 0 });
  assert.equal(back.back(), 'keyboard');
  back.sync(['settings']);
  assert.equal(back.back(), 'settings');
  assert.equal(back.back(), null);
});

test('a dialog that ignores Back is not given another entry, so the next Back leaves', () => {
  const back = new OverlayBack<string>();
  back.sync(['busy']);
  assert.equal(back.back(), 'busy');
  assert.deepEqual(back.sync(['busy']), { push: 0, pop: 0 });
  assert.equal(back.back(), null);
  // Once it has gone, a later dialog of the same kind is a new one.
  back.sync([]);
  assert.deepEqual(back.sync(['busy']), { push: 1, pop: 0 });
});

test('dialogs that close together drop one entry each', () => {
  const back = new OverlayBack<string>();
  back.sync(['a', 'b']);
  assert.deepEqual(back.sync([]), { push: 0, pop: 2 });
});

test('the history entries are put right in one step: add what is missing, drop what is spare', () => {
  assert.deepEqual(historyEntriesFor(0, 1), { push: 1, pop: 0 }, 'a place that can go back gets one entry');
  assert.deepEqual(historyEntriesFor(1, 3), { push: 2, pop: 0 }, 'two sheets opened on top of it');
  assert.deepEqual(historyEntriesFor(3, 1), { push: 0, pop: 2 }, 'both sheets closed by their own buttons');
  assert.deepEqual(historyEntriesFor(1, 0), { push: 0, pop: 1 }, 'back on Add: nothing left to go back to');
  assert.deepEqual(historyEntriesFor(2, 2), { push: 0, pop: 0 });
  assert.deepEqual(historyEntriesFor(-1, Number.NaN), { push: 0, pop: 0 }, 'never a negative or broken count');
});

test('a dialog on top of a place: Back closes the dialog first, the next Back goes back a place', () => {
  const back = new OverlayBack<string>();
  let held = 0;
  const settle = (open: string[], placeCanGoBack: boolean) => {
    back.sync(open);
    const step = historyEntriesFor(held, back.depth + (placeCanGoBack ? 1 : 0));
    held += step.push - step.pop;
    return step;
  };
  assert.deepEqual(settle([], true), { push: 1, pop: 0 }, 'Edit: one entry for going back to Choose');
  assert.deepEqual(settle(['settings'], true), { push: 1, pop: 0 }, 'Settings opened on Edit');
  held -= 1; // Back pressed
  assert.equal(back.back(), 'settings', 'the first Back closes the sheet');
  assert.deepEqual(settle([], true), { push: 0, pop: 0 }, 'still one entry: the place\'s');
  held -= 1; // Back pressed again
  assert.equal(back.back(), null, 'no dialog: the place goes back');
  assert.deepEqual(settle([], true), { push: 1, pop: 0 }, 'now on Choose, which can still go back to Add');
  held -= 1;
  assert.deepEqual(settle([], false), { push: 0, pop: 0 }, 'on Add nothing is held, so the next Back leaves the app');
  assert.equal(held, 0);
});
