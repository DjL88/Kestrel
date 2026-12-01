/**
 * Drives and projects on other devices (Pro), end to end without a browser: two devices, each with its own storage,
 * photo records and outbox, running the app's own sync code against the control plane's own store (in-memory Firestore),
 * reached through a stand-in for the /v1/sync routes (the routes themselves are tested in services/control-plane). What one device keeps with the account, the other picks up; a newer choice on either side wins; file names
 * never reach the server; "Stop syncing and delete" empties it for both.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryFirestore } from '../../services/control-plane/test/memoryFirestore.ts';
import { AccountSyncStore } from '../../services/control-plane/src/accountSync.ts';
import { flushSync, pullPhotos, pullSync, queueSync, setSyncOn, stopSyncAndDelete, type SyncTransport } from './accountSyncClient.ts';
import { joinRemoteProjects, locationsFromSync, toSyncProject } from '../v3/ui/accountSyncRules.ts';
import { openPhotoSyncStore } from '../v3/ui/accountSyncPhotoStore.ts';
import { photoKey, type PersistedPhoto } from '../v3/engine/helpers.ts';
import type { V3ProjectsState } from '../v3/ui/projects.ts';
import type { V3FileLocation } from '../v3/engine/locations.ts';

const memoryStorage = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } }; };
const memoryBackend = () => { const map = new Map<string, unknown>(); return { get: async (k: string) => map.get(k), put: async (k: string, v: unknown) => { map.set(k, structuredClone(v)); }, remove: async (k: string) => { map.delete(k); } }; };

const FILES: V3FileLocation[] = [
  { path: 'dropbox:/Shoots/Skomer/DSC_0001.NEF', name: 'DSC_0001.NEF', size: 30_000_000, lastModified: 1_700_000_000_000 },
  { path: 'D:\\Shoots\\Skomer\\DSC_0002.NEF', name: 'DSC_0002.NEF', size: 31_000_000, lastModified: 1_700_000_001_000 },
];

function device(transport: SyncTransport) {
  const storage = memoryStorage();
  const records = new Map<string, PersistedPhoto>();
  const photoStore = { read: async (k: string) => records.get(k) ?? null, write: (k: string, v: PersistedPhoto) => { records.set(k, v); } };
  const photoSync = openPhotoSyncStore(photoStore, memoryBackend());
  let projects: V3ProjectsState = { projects: [], activeId: null };
  const locations = new Map<string, V3FileLocation[]>();
  const build = {
    setup: () => ({ drives: [{ kind: 'dropbox' as const, label: 'Dropbox', folder: null, nas: null }], copyTo: [] }),
    project: async (id: string) => { const r = projects.projects.find((p) => p.id === id); return r ? toSyncProject(r, locations.get(id) ?? [], 'Windows computer', Date.now()) : null; },
    photos: async (id: string) => photoSync.collect(id, locations.get(id) ?? [], Date.now()),
  };
  return {
    storage, records, photoSync, locations,
    get projects() { return projects; },
    set projects(v) { projects = v; },
    send: () => flushSync(build, transport, true, storage),
    async receive() {
      const { standing, pulled } = await pullSync(transport, true);
      assert.equal(standing, 'ready');
      const joined = joinRemoteProjects(projects, pulled!.projects);
      projects = joined.state;
      for (const p of joined.arrived) locations.set(p.id, locationsFromSync(p));
      for (const p of pulled!.projects) {
        const photos = await pullPhotos(p.id, 0, transport);
        if (photos?.length) await photoSync.apply(p.id, locations.get(p.id) ?? [], photos);
      }
    },
  };
}

test('two devices: the laptop keeps a shoot with the account, the desktop opens it with the same choices; the later choice wins', async () => {
  const sync = new AccountSyncStore(new MemoryFirestore());
  const h = { user: { accountId: 'acc-pro' } };
  {
    // The /v1/sync routes, as routesSync.ts answers them for a signed-in Pro account with the switch on.
    const transport: SyncTransport = {
      session: async () => 'session',
      request: async (method, path, _token, body) => {
        const id = h.user.accountId;
        const project = /^\/v1\/sync\/projects\/([^/?]+)(\/photos|\/delete)?(?:\?since=(\d+))?$/.exec(path);
        if (method === 'GET' && path === '/v1/sync') return { status: 200, body: { setup: await sync.setup(id), projects: await sync.projects(id) } };
        if (method === 'POST' && path === '/v1/sync/setup') return { status: 200, body: { setup: await sync.putSetup(id, body) } };
        if (method === 'POST' && path === '/v1/sync/delete') return { status: 200, body: { removed: await sync.forget(id) } };
        if (project && !project[2] && method === 'POST') return { status: 200, body: { project: await sync.putProject(id, { ...(body as object), id: decodeURIComponent(project[1]) }) } };
        if (project && project[2] === '/photos' && method === 'GET') return { status: 200, body: { photos: await sync.photos(id, decodeURIComponent(project[1]), Number(project[3] ?? 0)) } };
        if (project && project[2] === '/photos' && method === 'POST') return { status: 200, body: { photos: await sync.mergePhotos(id, decodeURIComponent(project[1]), (body as { photos: unknown[] }).photos) } };
        if (project && project[2] === '/delete' && method === 'POST') return { status: 200, body: { removedPhotos: await sync.deleteProject(id, decodeURIComponent(project[1])) } };
        return { status: 404, body: null };
      },
    };
    const laptop = device(transport);
    const desktop = device(transport);

    // The laptop: a shoot, two photos, a 4-star pick with a little exposure, then switched on and sent.
    laptop.projects = { projects: [{ id: 'v3-skomer', title: 'Puffins, Skomer', createdAt: 1, lastUpdatedAt: 10, photoCount: 2, picks: 1, edited: 1, cover: 'data:image/jpeg;base64,AAAA' }], activeId: 'v3-skomer' };
    laptop.locations.set('v3-skomer', FILES);
    laptop.records.set(photoKey(FILES[0]), { decision: 'keep', rating: 4, picked: true, recipe: null, strength: 1, manual: { exposure: 0.3 }, subjectName: 'Puffin' });
    setSyncOn(true, laptop.storage);
    queueSync({ setup: true, projects: ['v3-skomer'] }, laptop.storage);
    assert.equal(await laptop.send(), 'sent');

    // Nothing that names a file, no cover and no secret reached the server.
    const kept = JSON.stringify(await sync.export(h.user.accountId));
    assert.doesNotMatch(kept, /data:image|password|token/i);
    const photosKept = (await sync.photos(h.user.accountId, 'v3-skomer')).map((p) => p.key);
    assert.equal(photosKept.length, 1);
    assert.doesNotMatch(photosKept[0], /DSC/);

    // The desktop: the shoot arrives without a cover, with its locations (the path marked as the laptop's), and the choices.
    setSyncOn(true, desktop.storage);
    await desktop.receive();
    const arrived = desktop.projects.projects[0];
    assert.equal(arrived.title, 'Puffins, Skomer');
    assert.equal(arrived.cover, null);
    assert.deepEqual(desktop.locations.get('v3-skomer')!.map((f) => f.path), FILES.map((f) => f.path));
    const there = desktop.records.get(photoKey(FILES[0]))!;
    assert.deepEqual([there.rating, there.picked, there.decision, there.subjectName, there.manual], [4, true, 'keep', 'Puffin', { exposure: 0.3 }]);

    // Later, the desktop changes the stars; the laptop changes the subject. Both send; each picks up the other's change.
    await new Promise((resolve) => setTimeout(resolve, 5));
    desktop.records.set(photoKey(FILES[0]), { ...there, rating: 2 });
    queueSync({ projects: ['v3-skomer'] }, desktop.storage);
    assert.equal(await desktop.send(), 'sent');
    await new Promise((resolve) => setTimeout(resolve, 5));
    laptop.records.set(photoKey(FILES[0]), { ...laptop.records.get(photoKey(FILES[0]))!, subjectName: 'Atlantic puffin' });
    queueSync({ projects: ['v3-skomer'] }, laptop.storage);
    assert.equal(await laptop.send(), 'sent');
    await laptop.receive();
    await desktop.receive();
    for (const side of [laptop, desktop]) {
      const r = side.records.get(photoKey(FILES[0]))!;
      assert.deepEqual([r.rating, r.subjectName], [2, 'Atlantic puffin']);
    }

    // "Stop syncing and delete" on the laptop empties the account; both devices keep their own records.
    assert.equal(await stopSyncAndDelete(transport, laptop.storage), 'ok');
    assert.deepEqual(await sync.export(h.user.accountId), { setup: null, projects: [] });
    assert.equal(desktop.records.get(photoKey(FILES[0]))!.rating, 2);
  }
});
