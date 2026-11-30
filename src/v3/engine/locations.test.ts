import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchRelink, relinkedLocation, rememberLocations, reopenPlan, sanitiseLocations, type V3FileLocation } from './locations';
import { openLocationStore, type KeyValueBackend } from './persistence';

const at = (path: string, size = 100, lastModified = 1_700_000_000_000): V3FileLocation =>
  ({ path, name: path.split(/[\\/]/).at(-1)!, size, lastModified });

test('locations read back from storage: old projects (nothing stored) and broken entries give an empty or shorter list', () => {
  assert.deepEqual(sanitiseLocations(undefined), []);
  assert.deepEqual(sanitiseLocations(null), []);
  assert.deepEqual(sanitiseLocations({ files: 'nope' }), []);
  const good = at('/Volumes/Card/DCIM/DSC_0001.NEF');
  assert.deepEqual(sanitiseLocations([good, { path: '', name: 'x', size: 1, lastModified: 0 }, { path: '/a', name: 'a', size: -1, lastModified: 0 }, 'x', null]), [good]);
  // The name is always the path's own last part, never a stored claim.
  assert.deepEqual(sanitiseLocations([{ ...good, name: 'other.NEF' }]), [good]);
});

test('remembering adds new files once and moves a known file (same name, size and time) to its new path', () => {
  const a = at('/shoot/A.NEF');
  const b = at('/shoot/B.NEF', 200);
  let list = rememberLocations([], [a, b, a]);
  assert.deepEqual(list, [a, b]);
  const moved = at('/backup/A.NEF');
  list = rememberLocations(list, [moved]);
  assert.deepEqual(list, [moved, b]);
});

test('reopen: a recorded path whose file has the same size and time is opened; a gone or changed file is listed as not found', () => {
  const a = at('C:\\Photos\\A.NEF');
  const b = at('C:\\Photos\\B.NEF', 200);
  const c = at('C:\\Photos\\C.NEF', 300);
  const d = at('C:\\Photos\\D.NEF', 400);
  const plan = reopenPlan([a, b, c, d], [
    { size: 100, lastModified: a.lastModified },
    null,
    { size: 301, lastModified: c.lastModified },
    // FAT/exFAT cards round times by up to two seconds: still the same file.
    { size: 400, lastModified: d.lastModified + 1500 },
  ]);
  assert.deepEqual(plan.found.map((f) => f.path), [a.path, d.path]);
  assert.deepEqual(plan.missing.map((f) => f.path), [b.path, c.path]);
  // A found file keeps the recorded time, so its kept decisions (keyed by name, size and time) come back.
  assert.equal(plan.found[1].lastModified, d.lastModified);
});

test('relink attaches only a single candidate with the same name, size and time', () => {
  const missing = [at('/old/DSC_0001.NEF')];
  const result = matchRelink(missing, [at('/new/sub/DSC_0001.NEF'), at('/new/DSC_0002.NEF')]);
  assert.deepEqual(result.attach, [{ missing: missing[0], file: at('/new/sub/DSC_0001.NEF') }]);
  assert.deepEqual(result.ask, []);
  assert.deepEqual(result.notFound, []);
});

test('relink never auto-attaches a same-name file that is different: other size is not offered, other time is asked', () => {
  const missing = at('/old/DSC_0001.NEF', 100, 1000);
  const otherSize = at('/card2/DSC_0001.NEF', 999, 1000);
  assert.deepEqual(matchRelink([missing], [otherSize]), { attach: [], ask: [], notFound: [missing] });
  const otherTime = at('/card2/DSC_0001.NEF', 100, 9_000_000);
  const result = matchRelink([missing], [otherTime]);
  assert.deepEqual(result.attach, []);
  assert.deepEqual(result.ask, [{ missing, candidates: [otherTime], reason: 'time' }]);
});

test('relink asks when more than one file could be the photo, and when the time is not known', () => {
  const missing = at('/old/DSC_0001.NEF');
  const one = at('/a/DSC_0001.NEF');
  const two = at('/b/DSC_0001.NEF');
  assert.deepEqual(matchRelink([missing], [one, two]).ask, [{ missing, candidates: [one, two], reason: 'several' }]);
  const unknownTime = { ...one, lastModified: 0 };
  assert.deepEqual(matchRelink([missing], [unknownTime]).ask, [{ missing, candidates: [unknownTime], reason: 'time' }]);
});

test('relink: two missing photos that could both be one file are both asked, never both attached', () => {
  const first = at('/old1/IMG_0001.JPG');
  const second = at('/old2/IMG_0001.JPG');
  const candidate = at('/new/IMG_0001.JPG');
  const result = matchRelink([first, second], [candidate]);
  assert.deepEqual(result.attach, []);
  assert.equal(result.ask.length, 2);
  // A file already in use for another photo is never offered again.
  assert.deepEqual(matchRelink([first], [candidate], new Set([candidate.path])).notFound, [first]);
});

test('a relinked copy keeps the identity its decisions are kept under, and is recognised by its own time next time', () => {
  const missing = at('/old/A.NEF', 100, 1000);
  const copy = at('/new/A.NEF', 100, 50_000);
  const kept = relinkedLocation(missing, copy);
  assert.deepEqual(kept, { path: '/new/A.NEF', name: 'A.NEF', size: 100, lastModified: 1000, diskModified: 50_000 });
  assert.deepEqual(sanitiseLocations([kept]), [kept]);
  assert.deepEqual(reopenPlan([kept], [{ size: 100, lastModified: 50_000 }]).found, [kept]);
  assert.deepEqual(relinkedLocation(missing, at('/new/A.NEF', 100, 1000)), at('/new/A.NEF', 100, 1000));
  // Another letter case on disk: the name it was added with is kept, so its decisions still come back after a reload.
  const renamed = relinkedLocation(at('/old/a.nef', 100, 1000), at('/new/A.NEF', 100, 1000));
  assert.deepEqual(sanitiseLocations([renamed]), [{ path: '/new/A.NEF', name: 'a.nef', size: 100, lastModified: 1000 }]);
});

test('relink names match regardless of letter case (Windows and macOS disks), size and time still decide', () => {
  const missing = at('/old/dsc_0001.nef');
  const found = at('/new/DSC_0001.NEF');
  assert.deepEqual(matchRelink([missing], [found]).attach, [{ missing, file: found }]);
});

function memoryBackend(): KeyValueBackend & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(key) { return structuredClone(data.get(key)); },
    async put(key, value) { data.set(key, structuredClone(value)); },
    async remove(key) { data.delete(key); },
  };
}

test('location store round trip: each project keeps its files paths, and a project stored before paths reads as none', async () => {
  const backend = memoryBackend();
  const store = openLocationStore(backend);
  const files = [at('/Volumes/Card/DCIM/DSC_0001.NEF'), at('C:\\Users\\me\\Pictures\\IMG_0002.JPG', 200)];
  store.write('v3-a', files);
  await store.flush();
  assert.deepEqual(await openLocationStore(backend).read('v3-a'), files);
  assert.deepEqual(await store.read('v3-old'), []);
  backend.data.set('v3-broken', { files: [{ path: 3 }] });
  assert.deepEqual(await store.read('v3-broken'), []);
  await store.remove('v3-a');
  assert.deepEqual(await store.read('v3-a'), []);
});

test('location store fails soft without storage', async () => {
  const store = openLocationStore(null);
  store.write('v3-a', [at('/a.NEF')]);
  await store.flush();
  assert.deepEqual(await store.read('v3-a'), []);
});
