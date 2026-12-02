import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  answerRelink, droppedAsMissing, matchRelink, pathsInUse, relinkedLocation, rememberAdded, rememberLocations, rememberRelinked, reopenPlan, sameFileNow, sanitiseLocations, type V3FileLocation,
} from './locations';
import { openLocationStore, type KeyValueBackend } from './persistence';
import { photoKey } from './helpers';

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

test('remembering adds new files once; explicit Relink moves a known original to its new path', () => {
  const a = at('/shoot/A.NEF');
  const b = at('/shoot/B.NEF', 200);
  const list = rememberLocations([], [a, b, a]);
  assert.deepEqual(list, [a, b]);
  const moved = at('/backup/A.NEF');
  assert.deepEqual(rememberLocations(list, [moved]), [a, b]);
  const relinked = rememberRelinked({ files: list, dropped: [] }, [{ missing: a, file: moved }]);
  assert.deepEqual(relinked.files, [moved, b]);
  const stale = rememberRelinked(relinked, [{ missing: a, file: at('/third/A.NEF') }]);
  assert.deepEqual(stale, relinked, 'the answer about an old recorded path cannot override a newer link');
});

test('ordinary imports cannot redirect an existing catalogue link on a metadata-key collision', () => {
  const original = at('/Card one/DSC_0001.NEF');
  const collision = at('/Card two/DSC_0001.NEF');
  assert.equal(photoKey(original), photoKey(collision));
  const kept = rememberAdded({ files: [original], dropped: [] }, [collision], []);
  assert.deepEqual(kept.files, [original]);
  assert.deepEqual(reopenPlan(kept.files, [original]).found, [original]);
  assert.deepEqual(rememberAdded({ files: [], dropped: [] }, [original, collision], []).files, [original]);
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
  store.write('v3-a', { files, dropped: [] });
  await store.flush();
  assert.deepEqual((await openLocationStore(backend).read('v3-a')).files, files);
  assert.deepEqual(await store.read('v3-old'), { files: [], dropped: [] });
  backend.data.set('v3-broken', { files: [{ path: 3 }] });
  assert.deepEqual((await store.read('v3-broken')).files, []);
  await store.remove('v3-a');
  assert.deepEqual((await store.read('v3-a')).files, []);
});

test('location store fails soft without storage', async () => {
  const store = openLocationStore(null);
  store.write('v3-a', { files: [at('/a.NEF')], dropped: [] });
  await store.flush();
  assert.deepEqual(await store.read('v3-a'), { files: [], dropped: [] });
});

test('relink after a disk is reconnected: choosing the same folder finds every photo at its own recorded path', () => {
  // The external disk was not mounted when the project reopened, so every photo was not found.
  const a = at('/Volumes/Shoot/DSC_0001.NEF');
  const b = at('/Volumes/Shoot/DSC_0002.NEF', 200);
  const list = [a, b];
  const missing = reopenPlan(list, [null, null]).missing;
  // The person plugs the disk in and chooses the same folder: the files are back at the very same paths.
  const result = matchRelink(missing, [a, b], pathsInUse(list, missing));
  assert.deepEqual(result.attach, [{ missing: a, file: a }, { missing: b, file: b }]);
  assert.deepEqual(result.notFound, []);
  // A path that a found photo uses is still never offered for another.
  const c = at('/Volumes/Shoot/sub/DSC_0001.NEF', 100, 1_700_000_100_000);
  assert.deepEqual([...pathsInUse([a, c], [a])], [c.path]);
});

test('answering a relink question takes that file away from the other questions; a question left with none ends', () => {
  const first = at('/old1/IMG_0001.JPG');
  const second = at('/old2/IMG_0001.JPG');
  const one = at('/new/a/IMG_0001.JPG');
  const two = at('/new/b/IMG_0001.JPG');
  const asked = matchRelink([first, second], [one, two]).ask;
  assert.equal(asked.length, 2);
  const left = answerRelink(asked, asked[0], one);
  assert.deepEqual(left, [{ missing: second, candidates: [two], reason: 'several' }]);
  // One file both could be: once it is chosen for one photo, the other question has nothing left and ends.
  const shared = matchRelink([first, second], [one]).ask;
  assert.deepEqual(answerRelink(shared, shared[0], one), []);
  // Skip takes nothing away.
  assert.deepEqual(answerRelink(shared, shared[0], null), [shared[1]]);
});

test('remembering never gives one original to two photos, but keeps a new file that replaced a gone one at the same path', () => {
  const first = at('/old1/IMG_0001.JPG', 100, 1000);
  const second = at('/old2/IMG_0001.JPG', 100, 2000);
  const file = at('/new/IMG_0001.JPG', 100, 50_000);
  const list = rememberRelinked({ files: [first, second], dropped: [] }, [{ missing: first, file }]);
  assert.deepEqual(list.files, [relinkedLocation(first, file), second]);
  // The same file claimed for a second photo is refused: the first keeps it, the second stays where it was recorded.
  assert.deepEqual(rememberRelinked(list, [{ missing: second, file }]), list);
  // A card reformatted and reshot: a different file (other time) now at a path a gone photo used. Both are kept,
  // and reopening tells them apart by time.
  const old = at('/Volumes/NIKON/DSC_0001.NEF', 100, 1000);
  const reshot = at('/Volumes/NIKON/DSC_0001.NEF', 100, 9_000_000);
  assert.deepEqual(rememberLocations([old], [reshot]), [old, reshot]);
});

test('a linked original is the same file only with the same size and time (two seconds of slack), its relinked time first', () => {
  const file = at('/a/A.NEF', 100, 1_000_000);
  assert.equal(sameFileNow(file, { size: 100, lastModified: 1_001_500 }), true);
  assert.equal(sameFileNow(file, { size: 100, lastModified: 1_010_000 }), false);
  assert.equal(sameFileNow(file, { size: 101, lastModified: 1_000_000 }), false);
  assert.equal(sameFileNow({ ...file, diskModified: 5_000_000 }, { size: 100, lastModified: 5_000_000 }), true);
  assert.equal(sameFileNow({ ...file, diskModified: 5_000_000 }, { size: 100, lastModified: 1_000_000 }), false);
  assert.equal(sameFileNow({ ...file, lastModified: 0 }, { size: 100, lastModified: 0 }), true);
});

test('photos dropped in (no path) are counted per project, and stop counting once added again with a path', () => {
  const a = at('/a/A.NEF');
  let entry = rememberAdded({ files: [], dropped: [] }, [], ['B.JPG|5|7', 'B.JPG|5|7', 'C.JPG|6|8']);
  assert.deepEqual(entry, { files: [], dropped: ['B.JPG|5|7', 'C.JPG|6|8'] });
  entry = rememberAdded(entry, [a, at('/b/C.JPG', 6, 8)], []);
  assert.deepEqual(entry, { files: [a, at('/b/C.JPG', 6, 8)], dropped: ['B.JPG|5|7'] });
});

test('location store keeps the dropped-in count beside the paths', async () => {
  const backend = memoryBackend();
  const store = openLocationStore(backend);
  store.write('v3-a', { files: [at('/a.NEF')], dropped: ['x|1|2'] });
  await store.flush();
  assert.deepEqual(await openLocationStore(backend).read('v3-a'), { files: [at('/a.NEF')], dropped: ['x|1|2'] });
  backend.data.set('v3-junk', { files: [], dropped: [3, 'ok'] });
  assert.deepEqual(await store.read('v3-junk'), { files: [], dropped: ['ok'] });
});

test('photos dropped in are looked for by folder: their key gives the name, size and time Find moved photos matches on', () => {
  const dropped = ['DSC_0001.NEF|33000000|1764600000000', 'odd|name.jpg|120|1764600001000', 'broken', 'x|notanumber|5', '|5|5'];
  const missing = droppedAsMissing(dropped);
  assert.deepEqual(missing, [
    { path: '', name: 'DSC_0001.NEF', size: 33000000, lastModified: 1764600000000 },
    { path: '', name: 'odd|name.jpg', size: 120, lastModified: 1764600001000 },
  ]);
  // The key a dropped photo's decisions are kept under is the key the found file is added with.
  assert.equal(photoKey(missing[0]), dropped[0]);
  // One folder choice: the file there with the same name, size and time is attached by itself, with its path.
  const inFolder = [{ path: 'D:\Photos\Dippers\DSC_0001.NEF', name: 'DSC_0001.NEF', size: 33000000, lastModified: 1764600000000 }];
  const result = matchRelink(missing, inFolder, pathsInUse([], missing));
  assert.equal(result.attach.length, 1);
  assert.equal(result.notFound.length, 1);
  const placed = relinkedLocation(result.attach[0].missing, result.attach[0].file);
  assert.equal(placed.path, inFolder[0].path);
  assert.equal(photoKey(placed), dropped[0]);
  // Once it has a path it is no longer counted as dropped, so the next reopen reads it from there without asking.
  assert.deepEqual(rememberAdded({ files: [], dropped: [dropped[0]] }, [placed], []), { files: [placed], dropped: [] });
});

test('location flushes are ordered even when an earlier write is slow', async () => {
  const backend = memoryBackend();
  const put = backend.put.bind(backend);
  let started!: () => void;
  let release!: () => void;
  const firstStarted = new Promise<void>((resolve) => { started = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let count = 0;
  backend.put = async (key, value) => {
    if (++count === 1) { started(); await blocked; }
    await put(key, value);
  };
  const store = openLocationStore(backend);
  const old = { files: [at('/old/A.NEF')], dropped: [] };
  const latest = { files: [at('/new/A.NEF')], dropped: ['B.JPG|5|7'] };
  store.write('project', old);
  const first = store.flush();
  await firstStarted;
  store.write('project', latest);
  const second = store.flush();
  const reading = store.read('project');
  await Promise.resolve();
  assert.equal(count, 1, 'the second write cannot overtake the first');
  release();
  await Promise.all([first, second]);
  assert.deepEqual(await reading, latest);
  assert.deepEqual(await openLocationStore(backend).read('project'), latest);
});

test('removing a project during a slow location flush cannot resurrect its links', async () => {
  const backend = memoryBackend();
  const put = backend.put.bind(backend);
  let started!: () => void;
  let release!: () => void;
  const firstStarted = new Promise<void>((resolve) => { started = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  backend.put = async (key, value) => { started(); await blocked; await put(key, value); };
  const store = openLocationStore(backend);
  store.write('project', { files: [at('/shoot/A.NEF')], dropped: [] });
  const saving = store.flush();
  await firstStarted;
  const removing = store.remove('project');
  const reading = store.read('project');
  release();
  await Promise.all([saving, removing]);
  assert.deepEqual(await reading, { files: [], dropped: [] });
  assert.deepEqual(await openLocationStore(backend).read('project'), { files: [], dropped: [] });
});

test('a failed location write stays available and the latest version is retried', async () => {
  const backend = memoryBackend();
  const put = backend.put.bind(backend);
  let fail = true;
  backend.put = async (key, value) => {
    if (fail) throw new Error('disk unavailable');
    await put(key, value);
  };
  const store = openLocationStore(backend);
  const first = { files: [at('/old/A.NEF')], dropped: [] };
  const latest = { files: [at('/new/A.NEF')], dropped: ['B.JPG|5|7'] };
  store.write('project', first);
  await store.flush();
  assert.deepEqual(await store.read('project'), first, 'the failed write remains available');
  assert.equal(backend.data.has('project'), false);
  store.write('project', latest);
  await store.flush();
  assert.deepEqual(await store.read('project'), latest);
  fail = false;
  await store.flush();
  assert.deepEqual(await openLocationStore(backend).read('project'), latest);
});

test('removal discards a failed pending location write', async () => {
  const backend = memoryBackend();
  backend.put = async () => { throw new Error('disk unavailable'); };
  const store = openLocationStore(backend);
  store.write('project', { files: [at('/shoot/A.NEF')], dropped: [] });
  await store.flush();
  await store.remove('project');
  await store.flush();
  assert.deepEqual(await store.read('project'), { files: [], dropped: [] });
  assert.equal(backend.data.has('project'), false);
});
