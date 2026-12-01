import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeProvider, startHarness } from './helpers.ts';
import { MemoryFirestore } from './memoryFirestore.ts';
import { AccountSyncStore } from '../src/accountSync.ts';

const fp = (n: number) => `fingerprint-${String(n).padStart(8, '0')}`;

test('Pro: drives, Copy to and projects are kept without any secret; two devices merge photo choices field by field', async () => {
  const sync = new AccountSyncStore(new MemoryFirestore());
  const h = await startHarness(fakeProvider(), undefined, { appDeps: { accountSync: sync } });
  try {
    const token = h.user.token;
    assert.deepEqual((await h.call('GET', '/v1/sync', { token })).body, { setup: null, projects: [] });

    const setup = await h.call('POST', '/v1/sync/setup', { token, body: {
      drives: [{ kind: 'nas', label: 'Studio', nas: { url: 'https://me:pw@nas.local/photo', username: 'photos', password: 'hunter2' } }, { kind: 'dropbox', label: 'Dropbox', accessToken: 'sl.x' }],
      copyTo: [{ kind: 'dropbox', label: 'Dropbox', root: '/InFlight', template: '{projectName}' }],
    } });
    assert.equal(setup.status, 200);
    assert.doesNotMatch(JSON.stringify(setup.body), /hunter2|pw@|sl\.x|accessToken|password/);

    const project = await h.call('POST', '/v1/sync/projects/skomer-1', { token, body: {
      title: 'Puffins, Skomer', photoCount: 2, cover: 'data:image/jpeg;base64,AAAA',
      locations: [{ link: 'dropbox:/Shoots/a.NEF', name: 'a.NEF', size: 5, lastModified: 7 }, { link: 'webfs:x/b.NEF', name: 'b.NEF' }],
    } });
    assert.equal(project.status, 200);
    assert.equal(project.body.project.locations.length, 1);
    assert.equal('cover' in project.body.project, false);

    // The phone, then the laptop: the later change wins per field.
    await h.call('POST', '/v1/sync/projects/skomer-1/photos', { token, body: { photos: [{ key: fp(1), stars: 3, pick: 'pick', recipe: { exposure: 0.2 }, at: { stars: 100, pick: 100, recipe: 100 } }] } });
    const merged = await h.call('POST', '/v1/sync/projects/skomer-1/photos', { token, body: { photos: [{ key: fp(1), stars: 5, recipe: { exposure: 0.4, mask: 'data:image/png;base64,AA' }, at: { stars: 200, recipe: 50 } }] } });
    assert.deepEqual(merged.body.photos[0], { key: fp(1), stars: 5, pick: 'pick', subject: null, recipe: { exposure: 0.2 }, at: { stars: 200, pick: 100, recipe: 100 } });
    assert.equal((await h.call('GET', '/v1/sync/projects/skomer-1/photos?since=150', { token })).body.photos.length, 1);
    assert.equal((await h.call('GET', '/v1/sync/projects/skomer-1/photos?since=250', { token })).body.photos.length, 0);

    // Photos for a project not kept yet are refused, not orphaned.
    assert.equal((await h.call('POST', '/v1/sync/projects/other/photos', { token, body: { photos: [{ key: fp(2) }] } })).status, 404);

    const all = await h.call('GET', '/v1/sync', { token });
    assert.equal(all.body.projects.length, 1);
    assert.deepEqual(all.body.setup.drives[0].nas, { url: 'https://nas.local/photo', username: 'photos' });

    // "Stop syncing and delete": everything goes; this device is untouched (nothing here to touch).
    const gone = await h.call('POST', '/v1/sync/delete', { token });
    assert.equal(gone.body.removed, 3);
    assert.deepEqual((await h.call('GET', '/v1/sync', { token })).body, { setup: null, projects: [] });
  } finally {
    await h.close();
  }
});

test('free accounts keep everything on the device (403), signed-out is 401, and deleting always works', async () => {
  const sync = new AccountSyncStore(new MemoryFirestore());
  const h = await startHarness(fakeProvider(), undefined, { appDeps: { accountSync: sync } });
  try {
    const freeId = await h.app.createAccount('free@example.test', 'free-password-123', 'user');
    const free = (await h.app.issueSession(freeId, 'user')).accessToken;
    const refused = await h.call('GET', '/v1/sync', { token: free });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'SYNC_NOT_PRO');
    assert.equal((await h.call('POST', '/v1/sync/setup', { token: free, body: {} })).status, 403);
    assert.equal((await h.call('POST', '/v1/sync/delete', { token: free })).status, 200);
    assert.equal((await h.call('GET', '/v1/sync', {})).status, 401);
  } finally {
    await h.close();
  }
});

test('off until the owner switches it on in production; not set up answers 503', async () => {
  const sync = new AccountSyncStore(new MemoryFirestore());
  const h = await startHarness(fakeProvider(), undefined, { requireAdminSwitch: true, appDeps: { accountSync: sync } });
  try {
    const off = await h.call('GET', '/v1/sync', { token: h.user.token });
    assert.equal(off.status, 503);
    assert.equal(off.body.error.code, 'SYNC_OFF');
    assert.equal((await h.call('POST', '/v1/admin/switches/set', { token: h.adminToken, body: { key: 'account-sync', on: true } })).status, 200);
    assert.equal((await h.call('GET', '/v1/sync', { token: h.user.token })).status, 200);
  } finally {
    await h.close();
  }
  const bare = await startHarness(fakeProvider());
  try {
    const missing = await bare.call('GET', '/v1/sync', { token: bare.user.token });
    assert.equal(missing.status, 503);
    assert.equal(missing.body.error.code, 'SYNC_NOT_CONFIGURED');
  } finally {
    await bare.close();
  }
});

test('account deletion and "Download my data" cover everything kept', async () => {
  const sync = new AccountSyncStore(new MemoryFirestore(), () => 1_000);
  await sync.putSetup('acc-1', { drives: [{ kind: 'googledrive', label: 'Drive' }] });
  await sync.putProject('acc-1', { id: 'p1', title: 'One', locations: [{ link: 'googledrive:/1AbCdEfGhIjK', name: 'a.NEF' }] });
  await sync.mergePhotos('acc-1', 'p1', [{ key: fp(3), stars: 4, at: { stars: 10 } }]);
  await sync.putProject('acc-2', { id: 'p1', title: 'Someone else' });
  const exported = await sync.export('acc-1');
  assert.equal(exported.projects[0].photos[0].stars, 4);
  assert.equal(exported.setup!.drives[0].kind, 'googledrive');
  assert.equal(await sync.forget('acc-1'), 3);
  assert.deepEqual(await sync.export('acc-1'), { setup: null, projects: [] });
  // Another account's records are never touched.
  assert.equal((await sync.projects('acc-2')).length, 1);
});
