import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { CullingState as CoreState } from '../../core/types';
import { DEFAULT_EDIT } from '../../core/photoEdits';
import type { PersistedPhoto } from '../engine/helpers';
import type { V3ProjectFiles } from '../engine/locations';
import type { LocationStore, PhotoStore } from '../engine/persistence';
import { PROJECTS_KEY, readProjects } from './projects';
import {
  V2_CARRIED_KEY, V2_DB_NAME, V2_PROJECT_PREFIX, V2_STORE_CATALOGUE, V2_STORE_FILES, bringV2ProjectsAcross, carryV2Project,
  type CullingState, type PhotoFrame, type V2Catalogue, type V2FileFact,
} from './v2Projects';

const frame = (id: string, extra: Partial<PhotoFrame> = {}): PhotoFrame => ({
  id, stableKey: `k-${id}`, filename: `${id}.NEF`, sequenceIndex: 0, decision: 'unreviewed', isDemo: false, sourceKind: 'file',
  ...extra,
} as PhotoFrame);

const shoot = (frames: PhotoFrame[], extra: Partial<CullingState['shoot']> = {}): CullingState => ({
  shoot: { id: 'p1', title: 'Kites at Gigrin', sourceKind: 'local-files', totalFrames: frames.length, createdAt: 100, lastUpdatedAt: 200, ...extra },
  frames,
} as CullingState);

const edit = { ...DEFAULT_EDIT, exposure: 0.4 };

test('V2\'s catalogue names match the store V2 wrote (src/providers/browserCatalogueStore.ts)', () => {
  // Read as text by its path (not `new URL(…, import.meta.url)`, which V3's model walk would follow as a module).
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'providers', 'browserCatalogueStore.ts'), 'utf8');
  assert.match(source, new RegExp(`DB_NAME = '${V2_DB_NAME}'`));
  assert.match(source, new RegExp(`STORE_CATALOGUE = '${V2_STORE_CATALOGUE}'`));
  assert.match(source, new RegExp(`STORE_FILES = '${V2_STORE_FILES}'`));
  assert.match(source, new RegExp(`PROJECT_PREFIX = '${V2_PROJECT_PREFIX}'`));
});

test('a V2 project keeps its name, dates, keeps, set-asides, stars and edits under V3\'s key for each file', () => {
  const facts: Record<string, V2FileFact> = {
    a: { name: 'a.NEF', size: 10, lastModified: 1000, path: 'D:\\Shoot\\a.NEF' },
    b: { name: 'b.NEF', size: 20, lastModified: 2000 },
    c: { name: 'c.NEF', size: 30, lastModified: 3000, path: 'D:\\Shoot\\c.NEF' },
  };
  const carried = carryV2Project(shoot([
    frame('a', { decision: 'keep', rating: 4, edit }),
    frame('b', { decision: 'reject' }),
    frame('c'),
    frame('lost', { decision: 'keep', rating: 5 }),
  ]), (f) => facts[f.stableKey.slice(2)] ?? null)!;
  assert.deepEqual(carried.record, { id: 'v2-p1', title: 'Kites at Gigrin', createdAt: 100, lastUpdatedAt: 200, photoCount: 4, picks: 1, edited: 1, cover: null });
  const byKey = new Map(carried.photos);
  const a = byKey.get('a.NEF|10|1000')!;
  assert.equal(a.decision, 'keep');
  assert.equal(a.rating, 4);
  assert.equal(a.recipe?.exposure, 0.4, 'V2\'s edit comes back as the recipe');
  assert.equal(a.strength, 1);
  assert.equal(a.picked, true, 'a kept, edited photo is a pick, so its edit is shown');
  assert.equal(byKey.get('b.NEF|20|2000')?.decision, 'reject');
  assert.equal(byKey.get('b.NEF|20|2000')?.picked, false);
  assert.equal(byKey.has('c.NEF|30|3000'), false, 'nothing decided: nothing written');
  assert.deepEqual(carried.files.map((f) => f.path), ['D:\\Shoot\\a.NEF', 'D:\\Shoot\\c.NEF'], 'the desktop project reopens its photos');
  assert.equal(carried.unmatched, 1, 'a photo whose file is not known is counted, never guessed');
});

test('a kept photo V2 never edited is not handed to Auto; demo, removed and second-version photos and deleted projects stay behind', () => {
  const fact = (f: PhotoFrame): V2FileFact => ({ name: f.filename, size: 1, lastModified: 1 });
  const kept = carryV2Project(shoot([frame('k', { decision: 'keep' })]), fact)!;
  assert.equal(kept.photos[0][1].picked, false);
  assert.equal(kept.photos[0][1].recipe, null);
  const mixed = carryV2Project(shoot([
    frame('real'), frame('demo', { isDemo: true }), frame('gone', { removedAt: 5 }),
    frame('copy', { virtualCopy: { originalFrameId: 'real', number: 2 } }),
  ]), fact)!;
  assert.equal(mixed.record.photoCount, 1);
  assert.equal(carryV2Project(shoot([frame('x')], { trashedAt: 9 }), fact), null);
  assert.equal(carryV2Project(shoot([frame('demo', { isDemo: true })]), fact), null);
  assert.equal(carryV2Project({} as CullingState, fact), null);
});

test('a broken V2 edit or rating is never trusted', () => {
  const carried = carryV2Project(shoot([frame('a', { decision: 'keep', rating: 9, edit: { exposure: 'loud' } as never })]),
    () => ({ name: 'a.NEF', size: 1, lastModified: 1 }))!;
  const [, photo] = carried.photos[0];
  assert.equal(photo.recipe, null);
  assert.equal(photo.rating, 5);
  assert.equal(carried.record.edited, 0);
});

const memoryStorage = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, map };
};
const memoryPhotos = (start: [string, PersistedPhoto][] = []) => {
  const map = new Map(start);
  const store: PhotoStore = { read: async (k) => map.get(k) ?? null, write: (k, v) => { map.set(k, v); }, flush: async () => {}, close: () => {} };
  return { store, map };
};
const memoryLocations = () => {
  const map = new Map<string, V3ProjectFiles>();
  const store: LocationStore = { read: async (id) => map.get(id) ?? { files: [], dropped: [] }, write: (id, e) => { map.set(id, e); }, flush: async () => {}, remove: async (id) => { map.delete(id); } };
  return { store, map };
};

test('bringing V2 across: desktop paths checked on disk now, browser copies by their file, V3\'s own choices win, once only', async () => {
  const storage = memoryStorage();
  storage.setItem(PROJECTS_KEY, JSON.stringify({ projects: [{ id: 'v3-own', title: 'Mine', createdAt: 1, lastUpdatedAt: 900, photoCount: 2, picks: 0, edited: 0, cover: null }], activeId: 'v3-own' }));
  const v3Choice: PersistedPhoto = { decision: 'reject', rating: 1, picked: false, recipe: null, strength: 1 };
  const photos = memoryPhotos([['b.NEF|20|2000', v3Choice]]);
  const locations = memoryLocations();
  let closed = false;
  const catalogue: V2Catalogue = {
    states: [
      shoot([frame('a', { stableKey: 'local-file://a.NEF::10::1000', decision: 'keep', rating: 3, sourcePath: 'D:\\Shoot\\a.NEF' }), frame('gone', { decision: 'keep', sourcePath: 'D:\\Shoot\\gone.NEF' })]),
      shoot([frame('b', { decision: 'keep', rating: 5 })], { id: 'p2', title: 'Web shoot' }),
    ],
    keptCopy: async (key) => (key === 'k-b' ? { name: 'b.NEF', size: 20, lastModified: 2000 } : null),
    close: () => { closed = true; },
  };
  const stat = async (paths: readonly string[]) => paths.map((p) => (p.endsWith('a.NEF') ? { size: 10, lastModified: 1000 } : null));
  const result = await bringV2ProjectsAcross({ catalogue: async () => catalogue, stat, photos: photos.store, locations: locations.store, storage });
  assert.deepEqual(result, { projects: 2, photos: 1, unmatched: 1 });
  assert.equal(closed, true);
  assert.equal(photos.map.get('a.NEF|10|1000')?.decision, 'keep');
  assert.equal(photos.map.get('a.NEF|10|1000')?.rating, 3);
  assert.deepEqual(photos.map.get('b.NEF|20|2000'), v3Choice, 'a choice V3 already holds is never overwritten');
  assert.deepEqual(locations.map.get('v2-p1')?.files.map((f) => f.path), ['D:\\Shoot\\a.NEF']);
  const listed = readProjects(storage);
  assert.deepEqual(listed.projects.map((p) => p.id), ['v3-own', 'v2-p1', 'v2-p2']);
  assert.equal(listed.activeId, 'v3-own', 'the open V3 project stays open');
  assert.equal(storage.getItem(V2_CARRIED_KEY), '1');

  // Once only: a second start reads nothing.
  let asked = false;
  const again = await bringV2ProjectsAcross({ catalogue: async () => { asked = true; return catalogue; }, stat, photos: photos.store, locations: locations.store, storage });
  assert.deepEqual(again, { projects: 0, photos: 0, unmatched: 0 });
  assert.equal(asked, false);
});

test('what V2 stored is what is read: core\'s project record fits the shape read here (checked by the type check)', () => {
  const fits = (state: CoreState): CullingState => state;
  assert.equal(typeof fits, 'function');
});

test('no V2 catalogue or no storage: V3 opens as usual and nothing is written', async () => {
  const storage = memoryStorage();
  const photos = memoryPhotos();
  const locations = memoryLocations();
  assert.deepEqual(await bringV2ProjectsAcross({ catalogue: async () => null, stat: null, photos: photos.store, locations: locations.store, storage }), { projects: 0, photos: 0, unmatched: 0 });
  assert.equal(storage.getItem(V2_CARRIED_KEY), '1');
  assert.equal(storage.getItem(PROJECTS_KEY), null);
  assert.deepEqual(await bringV2ProjectsAcross({ catalogue: async () => { throw new Error('never asked'); }, stat: null, photos: photos.store, locations: locations.store, storage: null }), { projects: 0, photos: 0, unmatched: 0 });
});

test('a failed write is tried again next start, and a project already across is not added twice', async () => {
  const storage = memoryStorage();
  const photos = memoryPhotos();
  const locations = memoryLocations();
  const catalogue: V2Catalogue = { states: [shoot([frame('a', { decision: 'keep' })])], keptCopy: async () => ({ name: 'a.NEF', size: 1, lastModified: 1 }), close: () => {} };
  const failing = { getItem: storage.getItem, setItem: () => { throw new Error('full'); } };
  assert.equal((await bringV2ProjectsAcross({ catalogue: async () => catalogue, stat: null, photos: photos.store, locations: locations.store, storage: failing })).projects, 0);
  assert.equal(storage.getItem(V2_CARRIED_KEY), null, 'not marked done');
  assert.equal((await bringV2ProjectsAcross({ catalogue: async () => catalogue, stat: null, photos: photos.store, locations: locations.store, storage })).projects, 1);
  storage.map.delete(V2_CARRIED_KEY);
  assert.equal((await bringV2ProjectsAcross({ catalogue: async () => catalogue, stat: null, photos: photos.store, locations: locations.store, storage })).projects, 0);
  assert.equal(readProjects(storage).projects.length, 1);
});

test('an old path now holding another photo preserves the original rating without linking the replacement', async () => {
  const photos = memoryPhotos();
  const locations = memoryLocations();
  const storage = memoryStorage();
  const catalogue: V2Catalogue = {
    states: [shoot([frame('a', { sourcePath: '/photos/a.NEF', stableKey: 'local-file://a.NEF::10::1000', rating: 4 })])],
    keptCopy: async () => null,
    close() {},
  };
  await bringV2ProjectsAcross({ catalogue: async () => catalogue, stat: async () => [{ size: 20, lastModified: 2000 }], photos: photos.store, locations: locations.store, storage });
  assert.equal(photos.map.get('a.NEF|10|1000')?.rating, 4);
  assert.equal(photos.map.has('a.NEF|20|2000'), false);
  assert.equal(locations.map.get('v2-p1'), undefined);
});

test('a dropped photo write leaves the migration pending for next launch', async () => {
  const photos = memoryPhotos();
  const locations = memoryLocations();
  const storage = memoryStorage();
  const catalogue: V2Catalogue = {
    states: [shoot([frame('a', { rating: 4 })])],
    keptCopy: async () => ({ name: 'a.NEF', size: 10, lastModified: 1000 }),
    close() {},
  };
  const args = { catalogue: async () => catalogue, stat: null, locations: locations.store, storage };
  await bringV2ProjectsAcross({ ...args, photos: { ...photos.store, write() {} } });
  assert.equal(storage.getItem(V2_CARRIED_KEY), null);
  assert.equal(readProjects(storage).projects.length, 0);
  await bringV2ProjectsAcross({ ...args, photos: photos.store });
  assert.equal(photos.map.get('a.NEF|10|1000')?.rating, 4);
  assert.equal(storage.getItem(V2_CARRIED_KEY), '1');
});
