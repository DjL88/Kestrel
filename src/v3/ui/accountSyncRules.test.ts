/** Drives and projects on other devices (Pro), the app's pure rules. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceName, drivesToConnect, joinRemoteProjects, locationsFromSync, setupDrives, toSyncProject } from './accountSyncRules';
import type { V3ProjectsState } from './projects';
import { sanitiseProject } from '../../core/accountSync';

const record = (id: string, lastUpdatedAt: number, extra: Partial<V3ProjectsState['projects'][number]> = {}) =>
  ({ id, title: id, createdAt: 1, lastUpdatedAt, photoCount: 2, picks: 1, edited: 0, cover: null, ...extra });

test('out: only connected drives, a NAS with its address and user and never a password; projects never carry a cover', () => {
  assert.deepEqual(setupDrives(['dropbox', 'nas'], { url: 'https://nas.local/photo', username: 'me' }), [
    { kind: 'nas', label: 'NAS', folder: null, nas: { url: 'https://nas.local/photo', username: 'me' } },
    { kind: 'dropbox', label: 'Dropbox', folder: null, nas: null },
  ]);
  assert.deepEqual(setupDrives(['nas'], null), []);
  const project = toSyncProject(record('v3-a', 5, { cover: 'data:image/jpeg;base64,AA' }), [
    { path: 'dropbox:/Shoots/a.NEF', name: 'a.NEF', size: 3, lastModified: 4 },
    { path: 'D:\\Shoots\\b.NEF', name: 'b.NEF', size: 5, lastModified: 6 },
  ], 'Windows computer', 99);
  assert.equal('cover' in project, false);
  assert.deepEqual(project.locations.map((l) => l.device), [null, 'Windows computer']);
  // The server's own cleaning keeps both (and would drop a browser handle).
  assert.equal(sanitiseProject(project, 99)!.locations.length, 2);
  assert.deepEqual(locationsFromSync(project)[0], { path: 'dropbox:/Shoots/a.NEF', name: 'a.NEF', size: 3, lastModified: 4 });
});

test('in: new projects join without a cover; a newer one updates title and counts but keeps this device\'s cover; the open shoot is left alone', () => {
  const local: V3ProjectsState = { projects: [record('v3-a', 10, { cover: 'data:image/jpeg;base64,MINE', title: 'Old' }), record('v3-open', 10)], activeId: 'v3-open' };
  const remote = [
    { ...toSyncProject(record('v3-a', 20, { title: 'Puffins' }), [], 'Mac', 20) },
    { ...toSyncProject(record('v3-new', 30), [], 'Mac', 30) },
    { ...toSyncProject(record('v3-open', 40, { title: 'Changed elsewhere' }), [], 'Mac', 40) },
    { ...toSyncProject(record('v3-a', 5), [], 'Mac', 5) },
  ];
  const { state, arrived } = joinRemoteProjects(local, remote);
  assert.deepEqual(arrived.map((p) => p.id), ['v3-a', 'v3-new']);
  const a = state.projects.find((p) => p.id === 'v3-a')!;
  assert.equal(a.title, 'Puffins');
  assert.equal(a.cover, 'data:image/jpeg;base64,MINE');
  assert.equal(state.projects.find((p) => p.id === 'v3-new')!.cover, null);
  assert.equal(state.projects.find((p) => p.id === 'v3-open')!.title, 'v3-open');
  assert.equal(state.activeId, 'v3-open');
  assert.deepEqual(state.projects.map((p) => p.id), ['v3-new', 'v3-a', 'v3-open']);
  // Nothing new: the very same state back (no write).
  assert.equal(joinRemoteProjects(state, [remote[3]]).state, state);
});

test('reopen: photos in a drive not connected here ask for that drive, in Settings order; other devices\' paths go to Relink', () => {
  const missing = [
    { path: 'onedrive:/a.NEF', name: 'a', size: 1, lastModified: 1 },
    { path: 'dropbox:/b.NEF', name: 'b', size: 1, lastModified: 1 },
    { path: 'dropbox:/c.NEF', name: 'c', size: 1, lastModified: 1 },
    { path: 'D:\\d.NEF', name: 'd', size: 1, lastModified: 1 },
  ];
  assert.deepEqual(drivesToConnect(missing, new Set()), ['dropbox', 'onedrive']);
  assert.deepEqual(drivesToConnect(missing, new Set(['dropbox'])), ['onedrive']);
});

test('this device is named plainly unless the person named it', () => {
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', null), 'Windows computer');
  assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)', null), 'Mac');
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', null), 'iPhone');
  assert.equal(deviceName('anything', '  Studio PC '), 'Studio PC');
});
