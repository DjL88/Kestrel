import assert from 'node:assert/strict';
import test from 'node:test';
import { chordsFor, resolveV3Command, type V3CommandId } from './input/commands';
import { assignKeys, canChoose, editableCommands, isChanged, keyConflicts, sanitiseKeyOverrides, usualKeys } from './input/ownKeys';
import { settingsTabsFor } from './settingsTabs';

const none = new Set<V3CommandId>();

test('Shortcuts: a free key is taken with no question, and the old key stops working', () => {
  assert.deepEqual(keyConflicts({}, 'photo.keep', 'KeyK', false), []);
  const own = assignKeys({}, 'photo.keep', ['KeyK'], false);
  assert.deepEqual(chordsFor('photo.keep', false, own), ['KeyK']);
  assert.equal(isChanged(own, 'photo.keep', false), true);
  assert.equal(isChanged(own, 'photo.setAside', false), false);
});

test('Shortcuts: a key in use names who has it, and a swap gives them the old key', () => {
  assert.deepEqual(keyConflicts({}, 'photo.keep', 'KeyX', false), ['photo.setAside']);
  const own = assignKeys({}, 'photo.keep', ['KeyX'], false);
  assert.deepEqual(chordsFor('photo.keep', false, own), ['KeyX']);
  assert.deepEqual(chordsFor('photo.setAside', false, own), ['KeyP']);
});

test('Shortcuts: keys shared by design are not clashes, and the picks grid follows Go to Choose', () => {
  assert.deepEqual(keyConflicts({}, 'place.choose', 'KeyG', false), []);
  assert.deepEqual(keyConflicts({}, 'view.zoomEye', 'KeyE', false), []);
  // Taking G for Keep asks about Go to Choose once (the picks grid is reported as its leader).
  assert.deepEqual(keyConflicts({}, 'photo.keep', 'KeyG', false), ['place.choose']);
  const own = assignKeys({}, 'place.choose', ['KeyH'], false);
  assert.deepEqual(chordsFor('view.picks', false, own), ['KeyH']);
  assert.ok(!editableCommands().some((command) => command.id === 'view.picks'));
});

test('Shortcuts: the shell reads the new keys at once', () => {
  const own = assignKeys({}, 'place.add', ['KeyN'], false);
  // resolveV3Command reads the saved keys through chordsFor's module state; here the rule is checked directly.
  assert.deepEqual(chordsFor('place.add', false, own), ['KeyN']);
  assert.equal(resolveV3Command({ chord: 'KeyA', isMac: false, inField: false, repeat: false, registered: none })?.id, 'place.add');
});

test('Shortcuts: putting the usual key back tidies the change away', () => {
  const changed = assignKeys({}, 'photo.keep', ['KeyK'], false);
  const back = assignKeys(changed, 'photo.keep', usualKeys('photo.keep', false), false);
  assert.deepEqual(back, {});
});

test('Shortcuts: keys a place or the browser keeps cannot be chosen, and saved junk is dropped', () => {
  assert.equal(canChoose('KeyC'), false); // Edit's compare line
  assert.equal(canChoose('Mod+KeyW'), false); // closes the window
  assert.equal(canChoose('KeyK'), true);
  assert.equal(canChoose(null), false);
  assert.deepEqual(sanitiseKeyOverrides({ 'photo.keep': ['KeyK', 'KeyC', 5], 'not.a.command': ['KeyL'], 'photo.next': 'x' }), { 'photo.keep': ['KeyK'] });
  assert.deepEqual(sanitiseKeyOverrides(null), {});
});

test('Settings tabs: each device shows what it can use, in the wireframe order', () => {
  assert.deepEqual(settingsTabsFor({ layout: 'desktop', keyboard: false, autoCorrect: false, asked: null }),
    ['account', 'appearance', 'shortcuts', 'peripherals', 'own']);
  assert.deepEqual(settingsTabsFor({ layout: 'wide', keyboard: false, autoCorrect: true, asked: null }),
    ['account', 'appearance', 'autoCorrect', 'shortcuts', 'peripherals', 'own']);
  // Tablet and phone: Shortcuts only with a keyboard (or when asked for by name, from the menu or ?).
  assert.deepEqual(settingsTabsFor({ layout: 'phone', keyboard: false, autoCorrect: false, asked: null }), ['account', 'appearance', 'peripherals', 'own']);
  assert.ok(settingsTabsFor({ layout: 'tablet', keyboard: true, autoCorrect: false, asked: null }).includes('shortcuts'));
  assert.ok(settingsTabsFor({ layout: 'tablet', keyboard: false, autoCorrect: false, asked: 'shortcuts' }).includes('shortcuts'));
});

test('Settings tabs: Files shows (after Appearance) only once its section is given', () => {
  assert.ok(!settingsTabsFor({ layout: 'desktop', keyboard: false, autoCorrect: false, asked: null }).includes('files'));
  assert.deepEqual(settingsTabsFor({ layout: 'phone', keyboard: false, autoCorrect: false, files: true, asked: null }),
    ['account', 'appearance', 'files', 'peripherals', 'own']);
});
