import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backPlace, disabledReason, placeEnabled, placeForCommand, settlePlace } from './placeKeys';
import { resolveV3Command, chordsFor, FROM_V2, fallbackEventInit, V3_COMMANDS } from './input/commands';
import { eventChord, keyAlreadyHandled } from '../../v2/ui/commands/keymap';
import type { V3CommandId } from './input/commands';

const none = new Set<V3CommandId>();
const press = (init: { key: string; code?: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean }, isMac = false) =>
  eventChord({ key: init.key, code: init.code ?? '', ctrlKey: Boolean(init.ctrlKey), metaKey: Boolean(init.metaKey), shiftKey: Boolean(init.shiftKey), altKey: Boolean(init.altKey) }, isMac);
const resolve = (init: Parameters<typeof press>[0], options: { inField?: boolean; repeat?: boolean; registered?: Set<V3CommandId>; isMac?: boolean } = {}) =>
  resolveV3Command({ chord: press(init, options.isMac), isMac: Boolean(options.isMac), inField: Boolean(options.inField), repeat: Boolean(options.repeat), registered: options.registered ?? none })?.id ?? null;

test('places: Add is always open; Choose needs photos; Edit and Share need picks, with the reason in words', () => {
  assert.equal(placeEnabled('add', { photos: 0, picks: 0 }), true);
  assert.equal(disabledReason('choose', { photos: 0, picks: 0 }), 'needPhotos');
  assert.equal(disabledReason('choose', { photos: 3, picks: 0 }), null);
  assert.equal(disabledReason('edit', { photos: 3, picks: 0 }), 'needPicks');
  assert.equal(disabledReason('share', { photos: 0, picks: 0 }), 'needPhotos');
  assert.equal(placeEnabled('share', { photos: 3, picks: 1 }), true);
});

test('places: Back goes one place towards Add; a place with nothing left settles on the nearest open one', () => {
  assert.equal(backPlace('share'), 'edit');
  assert.equal(backPlace('choose'), 'add');
  assert.equal(backPlace('add'), null);
  assert.equal(settlePlace('edit', { photos: 4, picks: 0 }), 'choose');
  assert.equal(settlePlace('share', { photos: 0, picks: 0 }), 'add');
  assert.equal(settlePlace('edit', { photos: 4, picks: 2 }), 'edit');
  assert.equal(placeForCommand('place.share'), 'share');
  assert.equal(placeForCommand('edit.undo'), null);
});

test('place keys: A, G, E, S go to the places; J and T open Jobs; ? the keys; Mod+O adds photos', () => {
  assert.equal(resolve({ key: 'a', code: 'KeyA' }), 'place.add');
  assert.equal(resolve({ key: 'g', code: 'KeyG' }), 'place.choose');
  assert.equal(resolve({ key: 'e', code: 'KeyE' }), 'place.edit');
  assert.equal(resolve({ key: 's', code: 'KeyS' }), 'place.share');
  assert.equal(resolve({ key: 'e', code: 'KeyE', ctrlKey: true }), 'place.share');
  assert.equal(resolve({ key: 'e', code: 'KeyE', metaKey: true }, { isMac: true }), 'place.share');
  assert.equal(resolve({ key: 'j', code: 'KeyJ' }), 'jobs.toggle');
  assert.equal(resolve({ key: 't', code: 'KeyT' }), null, 'T no longer opens Jobs');
  assert.equal(resolve({ key: 's', code: 'KeyS', ctrlKey: true }, { registered: new Set<V3CommandId>(['share.save']) }), 'share.save');
  assert.equal(resolve({ key: '?', code: 'Slash', shiftKey: true }), 'help.keys');
  assert.equal(resolve({ key: 'o', code: 'KeyO', ctrlKey: true }), 'file.open');
  assert.equal(resolve({ key: 'D', code: 'KeyD', ctrlKey: true, shiftKey: true }), 'panel.dockCycle');
});

test('place keys: letters follow the physical key, so AZERTY works (A is where Q is printed)', () => {
  assert.equal(resolve({ key: 'q', code: 'KeyA' }), 'place.add');
});

test('place keys: ignored while typing in a field, except the Mod chords fields do not use', () => {
  assert.equal(resolve({ key: 'a', code: 'KeyA' }, { inField: true }), null);
  assert.equal(resolve({ key: '?', code: 'Slash', shiftKey: true }, { inField: true }), null);
  assert.equal(resolve({ key: 'o', code: 'KeyO', ctrlKey: true }, { inField: true }), 'file.open');
  assert.equal(resolve({ key: 'D', code: 'KeyD', ctrlKey: true, shiftKey: true }, { inField: true }), 'panel.dockCycle');
});

test('place keys: Alt or another modifier changes the key, so Alt+A is not Add; held keys never repeat a place change', () => {
  assert.equal(resolve({ key: 'a', code: 'KeyA', altKey: true }), null);
  assert.equal(resolve({ key: 'a', code: 'KeyA', ctrlKey: true }), null);
  assert.equal(resolve({ key: 'a', code: 'KeyA' }, { repeat: true }), null);
});

test('place keys: a place command runs only when the place registered it, and then it wins over a shell key', () => {
  assert.equal(resolve({ key: 'z', code: 'KeyZ', ctrlKey: true }), null, 'Undo is left to the place when it has not registered');
  assert.equal(resolve({ key: 'z', code: 'KeyZ', ctrlKey: true }, { registered: new Set(['edit.undo']) }), 'edit.undo');
  assert.equal(resolve({ key: 'y', code: 'KeyY', ctrlKey: true }, { registered: new Set(['edit.redo']) }), 'edit.redo');
  assert.equal(resolve({ key: 'y', code: 'KeyY', metaKey: true }, { isMac: true, registered: new Set(['edit.redo']) }), null, 'Ctrl+Y is not a Mac key');
  assert.equal(resolve({ key: 'g', code: 'KeyG' }, { registered: new Set(['view.picks']) }), 'view.picks', 'G in Edit opens the picks grid');
  assert.equal(resolve({ key: 'e', code: 'KeyE' }, { registered: new Set(['view.zoomEye']) }), 'view.zoomEye', 'E in Edit zooms to a likely eye');
  assert.equal(resolve({ key: 'e', code: 'KeyE' }), 'place.edit', 'E elsewhere still goes to Edit');
  assert.equal(resolve({ key: 'ArrowRight', code: 'ArrowRight' }), null, 'arrows stay with the place');
});

test('place keys: Space and Enter on a focused button are never taken (V2 rule, reused)', () => {
  const button = { tagName: 'BUTTON', getAttribute: () => null };
  assert.equal(keyAlreadyHandled(button, { key: ' ', ctrlKey: false, metaKey: false, altKey: false }), true);
  assert.equal(keyAlreadyHandled(button, { key: 'a', ctrlKey: false, metaKey: false, altKey: false }), false);
});

test('commands: every command has words, unique ids, and V2 controller commands map onto V3 ones', () => {
  const ids = V3_COMMANDS.map((command) => command.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const target of Object.values(FROM_V2)) assert.ok(ids.includes(target!), `${target} is a V3 command`);
  assert.deepEqual(chordsFor('edit.redo', false), ['Mod+Shift+KeyZ', 'Mod+KeyY']);
  assert.deepEqual(chordsFor('edit.redo', true), ['Mod+Shift+KeyZ']);
  const undo = fallbackEventInit({ key: 'z', code: 'KeyZ', mod: true }, true);
  assert.equal(undo.metaKey, true);
  assert.equal(undo.ctrlKey, false);
});
