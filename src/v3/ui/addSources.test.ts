/** Add › "Add your photos" (owner's wireframe, 1 Dec): every way in, the one used last first; drives read only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addWays, DRIVES, driveRows, LAST_WAY_KEY, readLastWay, saveLastWay } from './addSources';
import { source } from '../../i18n/areas/v3/source';

test('with no drive connected: Add photos and Open folder; a phone that cannot pick folders gets Add photos only', () => {
  assert.deepEqual(addWays({ canPickFolders: true, connected: [], lastUsed: null }), ['photos', 'folder']);
  assert.deepEqual(addWays({ canPickFolders: false, connected: [], lastUsed: null }), ['photos']);
});

test('each connected drive gets a button, in the Settings order', () => {
  assert.deepEqual(addWays({ canPickFolders: true, connected: ['onedrive', 'dropbox', 'nas', 'googledrive'], lastUsed: null }), ['photos', 'folder', 'googledrive', 'nas', 'dropbox', 'onedrive']);
});

test('the way used last comes first and is the main button; one no longer offered is skipped', () => {
  assert.deepEqual(addWays({ canPickFolders: true, connected: ['dropbox'], lastUsed: 'dropbox' }), ['dropbox', 'photos', 'folder']);
  assert.deepEqual(addWays({ canPickFolders: true, connected: [], lastUsed: 'folder' }), ['folder', 'photos']);
  // Disconnected since, or a phone that cannot pick folders: Add photos stays first.
  assert.deepEqual(addWays({ canPickFolders: true, connected: [], lastUsed: 'dropbox' }), ['photos', 'folder']);
  assert.deepEqual(addWays({ canPickFolders: false, connected: [], lastUsed: 'folder' }), ['photos']);
  assert.deepEqual(addWays({ canPickFolders: true, connected: [], lastUsed: 'nonsense' }), ['photos', 'folder']);
});

test('the last-used way is kept on this device, and blocked storage never breaks Add', () => {
  const kept = new Map<string, string>();
  const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
  assert.equal(readLastWay(store), null);
  saveLastWay('onedrive', store);
  assert.equal(kept.get(LAST_WAY_KEY), 'onedrive');
  assert.equal(readLastWay(store), 'onedrive');
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(readLastWay(blocked), null);
  assert.doesNotThrow(() => saveLastWay('photos', blocked));
  assert.equal(readLastWay(null), null);
});

test('Drives in Settings: Connect when signed out, Disconnect when connected, and plain words (no button) where it cannot work here', () => {
  assert.deepEqual(DRIVES, ['googledrive', 'nas', 'dropbox', 'onedrive']);
  const rows = driveRows({ googledrive: 'signedOut', nas: 'signedOut', dropbox: 'signedIn', onedrive: 'signedOut' }).slice(2);
  assert.deepEqual(rows.map((row) => [row.kind, row.action, row.note]), [['dropbox', 'disconnect', 'driveConnected'], ['onedrive', 'connect', 'driveNotConnected']]);
  const blocked = driveRows({ googledrive: 'unregistered', nas: 'signedOut', dropbox: 'unregistered', onedrive: 'phoneApp' }).slice(2);
  assert.deepEqual(blocked.map((row) => row.action), [null, null]);
  assert.match(source[blocked[0].note], /not set up in this copy/);
  assert.match(source[blocked[1].note], /phone app/);
  for (const row of [...rows, ...blocked]) assert.ok(row.note in source, row.note);
});


test('offline: internet providers remain available but cannot replace local import as primary', () => {
  for (const lastUsed of ['googledrive', 'dropbox', 'onedrive']) {
    const env = { canPickFolders: true, connected: DRIVES, lastUsed };
    assert.deepEqual(addWays({ ...env, online: false }), ['photos', 'folder', ...DRIVES]);
    assert.equal(addWays({ ...env, online: true })[0], lastUsed);
    assert.equal(env.lastUsed, lastUsed);
  }
  assert.deepEqual(addWays({ canPickFolders: false, connected: ['googledrive'], lastUsed: 'googledrive', online: false }), ['photos', 'googledrive']);
});

test('offline keeps remembered folders and LAN NAS usable and primary', () => {
  for (const lastUsed of ['folder', 'nas']) {
    assert.equal(addWays({ canPickFolders: true, connected: DRIVES, lastUsed, online: false })[0], lastUsed);
  }
});
