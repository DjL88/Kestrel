import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, listable, moveHighlight, searchCommands, type SearchEntry } from './commandRanking';
import { V3_COMMANDS, commandById } from './input/commands';

const entries: SearchEntry[] = [
  { id: 'place.add', name: 'Go to Add photos', keys: ['A'] },
  { id: 'place.choose', name: 'Go to Choose', keys: ['G'] },
  { id: 'app.settings', name: 'Réglages', keys: ['Ctrl+,'] },
  { id: 'edit.undo', name: 'Undo', keys: ['Ctrl+Z'] },
  { id: 'photo.keep', name: 'Keep', keys: ['P'] },
  { id: 'view.zoomIn', name: 'Zoom in', keys: ['='] },
  { id: 'view.zoomOut', name: 'Zoom out', keys: ['-'] },
  { id: 'view.zoom', name: 'Fit or 100%', keys: ['Z'] },
];

test('every command is found by its name, without case or accents, in any word order', () => {
  assert.equal(fold('  Réglages  Écran '), 'reglages ecran');
  assert.equal(searchCommands(entries, 'reglages')[0].id, 'app.settings');
  assert.equal(searchCommands(entries, 'ZOOM IN')[0].id, 'view.zoomIn');
  assert.equal(searchCommands(entries, 'in zoom')[0].id, 'view.zoomIn');
  assert.deepEqual(searchCommands(entries, 'zoom').map((hit) => hit.id), ['view.zoomIn', 'view.zoomOut'],
    'a name that starts with the query comes first; ties keep the list order');
  assert.deepEqual(searchCommands(entries, 'nothing like this'), []);
});

test('a key typed on its own finds its command first', () => {
  assert.equal(searchCommands(entries, 'p')[0].id, 'photo.keep');
  assert.equal(searchCommands(entries, 'ctrl+z')[0].id, 'edit.undo');
  assert.equal(searchCommands(entries, 'z')[0].id, 'view.zoom');
});

test('an empty search lists everything in order, up to the limit', () => {
  assert.deepEqual(searchCommands(entries, '').map((hit) => hit.id), entries.map((entry) => entry.id));
  assert.equal(searchCommands(entries, '', 3).length, 3);
});

test('only commands that can run here are listed; slider steps and the search itself never are', () => {
  const none = new Set<never>();
  assert.equal(listable(commandById('app.settings'), none), true, 'shell commands always');
  assert.equal(listable(commandById('photo.keep'), none), true, 'a place command with a usual key the place understands');
  assert.equal(listable(commandById('share.save'), none), false, 'Save on Share only where Share has it');
  assert.equal(listable(commandById('share.save'), new Set(['share.save'])), true);
  for (const id of ['app.search', 'slider.up', 'slider.reset', 'view.picks'] as const) assert.equal(listable(commandById(id), new Set([id])), false, id);
  assert.ok(V3_COMMANDS.some((command) => command.id === 'app.search' && command.chords.includes('Mod+KeyK') && command.worksInFields));
});

test('arrows wrap, Home and End go to the ends, other keys do nothing', () => {
  assert.equal(moveHighlight('ArrowDown', 2, 3), 0);
  assert.equal(moveHighlight('ArrowUp', 0, 3), 2);
  assert.equal(moveHighlight('End', 0, 5), 4);
  assert.equal(moveHighlight('Home', 4, 5), 0);
  assert.equal(moveHighlight('PageDown', 1, 5), 4);
  assert.equal(moveHighlight('a', 1, 5), null);
  assert.equal(moveHighlight('ArrowDown', 0, 0), null);
});
