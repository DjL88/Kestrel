/** Round 2 (owner feedback, 30 Nov): the photo menu stays in the window, source cards are plain, Carry on names the shoot. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES, sourceCards } from './addSources';
import { menuPosition } from './ChooseMenu';
import { carryOnName } from './projects';
import { source } from '../../i18n/areas/v3/source';

test('the photo menu opens at the pointer and is kept inside the window', () => {
  const view = { width: 1000, height: 700 };
  assert.deepEqual(menuPosition({ x: 100, y: 120 }, { width: 200, height: 240 }, view), { left: 100, top: 120 });
  assert.deepEqual(menuPosition({ x: 950, y: 650 }, { width: 200, height: 240 }, view), { left: 792, top: 452 });
  assert.deepEqual(menuPosition({ x: -5, y: -5 }, { width: 200, height: 240 }, view), { left: 8, top: 8 });
});

test('sources: NAS, Dropbox, OneDrive, Google Drive; a folder where folders can be picked, Files otherwise; never a sign-in that leads nowhere', () => {
  assert.deepEqual(SOURCES, ['nas', 'dropbox', 'onedrive', 'googledrive']);
  const computer = sourceCards({ canPickFolders: true });
  assert.ok(computer.every((card) => card.action === 'folder' && card.signIn === false));
  const phone = sourceCards({ canPickFolders: false });
  assert.ok(phone.every((card) => card.action === 'files'));
  // Every word a card uses exists, and what is not in this build yet is always said.
  for (const card of [...computer, ...phone]) {
    for (const key of [card.button, card.tip, card.how, card.notYet]) assert.ok(key in source, key);
    assert.match(source[card.notYet], /not in this build yet/);
  }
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
