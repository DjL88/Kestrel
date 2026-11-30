import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDIT_TABS, isShellChord, photoKeyAction } from './photoKeys';

const free = { inField: false, onButton: false };
const key = (code: string, extra: Record<string, unknown> = {}) => ({ key: code.replace(/^Key|^Digit/, '').toLowerCase(), code, ...extra });

test('photo keys: ↑ ↓ change photo, 0 fits, 1 and 2 are 100% and 200%, C compare, M marks off, H histogram, D detail', () => {
  assert.deepEqual(photoKeyAction(key('ArrowUp', { key: 'ArrowUp' }), free, false), { type: 'previous' });
  assert.deepEqual(photoKeyAction(key('ArrowDown', { key: 'ArrowDown' }), free, false), { type: 'next' });
  assert.deepEqual(photoKeyAction(key('Digit0'), free, false), { type: 'zoomFit' });
  assert.deepEqual(photoKeyAction(key('Digit1'), free, false), { type: 'zoomPercent', fraction: 1 });
  assert.deepEqual(photoKeyAction(key('Digit2'), free, false), { type: 'zoomPercent', fraction: 2 });
  assert.deepEqual(photoKeyAction(key('KeyC'), free, false), { type: 'compare' });
  assert.deepEqual(photoKeyAction(key('KeyM'), free, false), { type: 'marksOff' });
  assert.deepEqual(photoKeyAction(key('KeyH'), free, false), { type: 'histogram' });
  assert.deepEqual(photoKeyAction(key('KeyD'), free, false), { type: 'zoomSubject' });
  assert.deepEqual(photoKeyAction(key('KeyR'), free, false), { type: 'tab', tab: 'frame' });
  assert.deepEqual(photoKeyAction({ key: 'F6', code: 'F6' }, free, false), { type: 'filmstrip' });
});

test('photo keys: AZERTY digits read the physical key; + typed with Shift is the registry zoom, not read twice', () => {
  assert.deepEqual(photoKeyAction({ key: 'à', code: 'Digit0' }, free, false), { type: 'zoomFit' });
  assert.deepEqual(photoKeyAction({ key: '&', code: 'Digit1' }, free, false), { type: 'zoomPercent', fraction: 1 });
  for (const plus of [{ key: '+', code: 'Equal', shiftKey: true }, { key: '+', code: 'NumpadAdd' }, { key: '-', code: 'NumpadSubtract' }]) {
    assert.ok(isShellChord(plus, false), plus.code);
    assert.equal(photoKeyAction(plus, free, false), null, plus.code);
  }
});

test('photo keys: Alt+1…5 open the five fixed tabs by the physical key (Option on a Mac too)', () => {
  assert.deepEqual(EDIT_TABS, ['auto', 'adjust', 'masks', 'frame', 'more']);
  EDIT_TABS.forEach((tab, i) => {
    assert.deepEqual(photoKeyAction({ key: '¡', code: `Digit${i + 1}`, altKey: true }, free, true), { type: 'tab', tab });
  });
  assert.equal(photoKeyAction({ key: '6', code: 'Digit6', altKey: true }, free, false), null);
});

test('photo keys: copy and paste the edit with Mod+Shift+C / V (Cmd on a Mac, Ctrl elsewhere)', () => {
  assert.deepEqual(photoKeyAction({ key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true }, free, false), { type: 'copyEdit' });
  assert.deepEqual(photoKeyAction({ key: 'V', code: 'KeyV', metaKey: true, shiftKey: true }, free, true), { type: 'pasteEdit' });
  assert.equal(photoKeyAction({ key: 'C', code: 'KeyC', metaKey: true, shiftKey: true }, free, false), null, 'Cmd is not Mod on Windows');
});

test('photo keys: nothing while typing in a field or on a slider; keys the shell registry owns are left to it', () => {
  const field = { inField: true, onButton: false };
  for (const code of ['KeyC', 'Digit1', 'ArrowUp', 'KeyM']) assert.equal(photoKeyAction(key(code), field, false), null, code);
  // ← → \ Z + − G Esc and Mod+Z are commands in the shell's one registry (input/commands.ts).
  for (const event of [{ key: 'ArrowRight', code: 'ArrowRight' }, { key: '\\', code: 'Backslash' }, { key: 'z', code: 'KeyZ' },
    { key: '=', code: 'Equal' }, { key: '-', code: 'Minus' }, { key: 'g', code: 'KeyG' }, { key: 'Escape', code: 'Escape' }]) {
    assert.ok(isShellChord(event, false), event.code);
    assert.equal(photoKeyAction(event, free, false), null, event.code);
  }
  assert.equal(photoKeyAction({ key: 'z', code: 'KeyZ', ctrlKey: true }, free, false), null);
});

test('photo keys: Space held pans; Space on a button is left to the button', () => {
  assert.deepEqual(photoKeyAction({ key: ' ', code: 'Space', type: 'keydown' }, free, false), { type: 'panHold', on: true });
  assert.deepEqual(photoKeyAction({ key: ' ', code: 'Space', type: 'keyup' }, free, false), { type: 'panHold', on: false });
  assert.equal(photoKeyAction({ key: ' ', code: 'Space', type: 'keydown', repeat: true }, free, false), null);
  assert.equal(photoKeyAction({ key: ' ', code: 'Space', type: 'keydown' }, { inField: false, onButton: true }, false), null);
  assert.equal(photoKeyAction({ key: 'c', code: 'KeyC', type: 'keyup' }, free, false), null, 'other keys act on key down only');
});
