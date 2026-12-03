import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COVER_MAX, EMPTY_PROJECTS, PROJECTS_KEY, changeRemovedPhotos, carryOnTarget, createProject, daysLeft, editedWhen, openAction, orderedProjects, purgeExpired,
  purgeProject, readProjects, recordSession, removeProject, renameProject, restoreProject, sanitiseProjects, setActive, setCover, setSort,
  toV2Project, writeProjects,
} from './projects';
import { ACCOUNT_HINT_KEY, accountHintWanted, dismissAccountHint, greetingName, proScreensOn } from './account';
import type { FlagSet } from '../../core/featureFlags';
import { SWIPE_REVEAL, swipeIntent, swipeOffset, swipeSettles } from './projectSwipe';

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); },
    clear: () => data.clear(), key: (i) => [...data.keys()][i] ?? null, get length() { return data.size; },
  } as Storage;
}

test('a V3 session maps to one project: created active, counts follow the session, empty sessions never wipe them', () => {
  let s = createProject(EMPTY_PROJECTS, 'a', 'Shoot 30 Nov', 1000);
  assert.equal(s.activeId, 'a');
  s = recordSession(s, { photoCount: 12, picks: 3, edited: 1 }, 2000);
  assert.deepEqual({ ...s.projects[0], cover: null }, { id: 'a', title: 'Shoot 30 Nov', createdAt: 1000, lastUpdatedAt: 2000, photoCount: 12, picks: 3, edited: 1, cover: null });
  // Same counts: the same state, so nothing is written and "last edited" does not move.
  assert.equal(recordSession(s, { photoCount: 12, picks: 3, edited: 1 }, 9000), s);
  // Forget / New close the photos; the shoot keeps its counts.
  assert.equal(recordSession(s, { photoCount: 0, picks: 0, edited: 0 }, 9000), s);
  // No active shoot: nothing changes.
  assert.equal(recordSession(setActive(s, null), { photoCount: 5, picks: 1, edited: 0 }, 9000).projects[0].photoCount, 12);
});

test('open goes to Choose only for the shoot that is open; any other asks for its photos again', () => {
  let s = createProject(EMPTY_PROJECTS, 'old', 'Old', 1);
  s = createProject(s, 'now', 'Now', 2);
  assert.equal(openAction(s, 'now', 4), 'choose');
  assert.equal(openAction(s, 'now', 0), 'readd');
  assert.equal(openAction(s, 'old', 4), 'readd');
});

test('Carry on is the most recently edited shoot (the same order as core sortProjects, edited)', () => {
  let s = createProject(EMPTY_PROJECTS, 'a', 'A', 1);
  s = createProject(s, 'b', 'B', 2);
  s = recordSession(setActive(s, 'a'), { photoCount: 2, picks: 1, edited: 0 }, 50);
  assert.deepEqual(orderedProjects(s).map((p) => p.id), ['a', 'b']);
  assert.equal(carryOnTarget(s)?.id, 'a');
  assert.equal(carryOnTarget(EMPTY_PROJECTS), null);
});

test('rename trims and ignores blanks; remove takes it off the list into Recently deleted and clears the active shoot', () => {
  let s = createProject(EMPTY_PROJECTS, 'a', 'A', 1);
  s = renameProject(s, 'a', '  Kestrels at dusk ', 5);
  assert.equal(s.projects[0].title, 'Kestrels at dusk');
  assert.equal(renameProject(s, 'a', '   ', 6), s);
  s = removeProject(s, 'a', 100);
  assert.deepEqual(s.projects, []);
  assert.equal(s.activeId, null);
  assert.deepEqual(s.deleted?.map((p) => [p.id, p.title, p.deletedAt]), [['a', 'Kestrels at dusk', 100]]);
  assert.equal(removeProject(s, 'missing', 200), s);
});

test('Recently deleted (V2): restore puts it back as it was, Delete now and 30 days remove it for good', () => {
  const day = 24 * 3600_000;
  let s = recordSession(createProject(EMPTY_PROJECTS, 'a', 'A', 1), { photoCount: 9, picks: 2, edited: 1 }, 2);
  s = createProject(s, 'b', 'B', 3);
  s = removeProject(removeProject(s, 'a', 10 * day), 'b', 20 * day);
  assert.deepEqual(s.deleted?.map((p) => p.id), ['b', 'a'], 'newest first');
  assert.equal(daysLeft(s.deleted![1], 10 * day), 30);
  assert.equal(daysLeft(s.deleted![1], 39.5 * day), 1);
  // Restore: back on the list with its counts, not opened, gone from Recently deleted.
  const back = restoreProject(s, 'a');
  assert.deepEqual(back.projects.map((p) => [p.id, p.photoCount, p.picks, 'deletedAt' in p]), [['a', 9, 2, false]]);
  assert.equal(back.activeId, null);
  assert.deepEqual(back.deleted?.map((p) => p.id), ['b']);
  assert.equal(restoreProject(s, 'nope'), s);
  // Delete now: only that one; the last one gone leaves no empty list behind.
  assert.deepEqual(purgeProject(s, 'b').deleted?.map((p) => p.id), ['a']);
  assert.equal('deleted' in purgeProject(purgeProject(s, 'b'), 'a'), false);
  // 30 days: 'a' (deleted on day 10) goes on day 40, 'b' stays.
  assert.deepEqual(purgeExpired(s, 39 * day).gone, []);
  assert.equal(purgeExpired(s, 39 * day).state, s);
  const later = purgeExpired(s, 40 * day);
  assert.deepEqual(later.gone, ['a']);
  assert.deepEqual(later.state.deleted?.map((p) => p.id), ['b']);
  // Kept across a reload, and a record cannot be both listed and deleted.
  const store = memory();
  writeProjects(s, store);
  assert.deepEqual(readProjects(store), s);
  const odd = sanitiseProjects({ projects: [{ id: 'x', title: 'X', createdAt: 1, lastUpdatedAt: 1 }], activeId: null,
    deleted: [{ id: 'x', title: 'X again', createdAt: 1, lastUpdatedAt: 1, deletedAt: 5 }, { id: 'y', title: 'Y', createdAt: 1, lastUpdatedAt: 1 }] });
  assert.equal('deleted' in odd, false, 'a duplicate id and a record without deletedAt are dropped');
});

test('sort (V2 hub orders): last edited by default, by name with numbers as numbers, or newest shoot first', () => {
  let s = createProject(EMPTY_PROJECTS, 'a', 'Shoot 10', 1);
  s = createProject(s, 'b', 'shoot 9', 2);
  s = createProject(s, 'c', 'Avocets', 3);
  s = recordSession(setActive(s, 'a'), { photoCount: 1, picks: 0, edited: 0 }, 50);
  assert.deepEqual(orderedProjects(s).map((p) => p.id), ['a', 'c', 'b']);
  const byName = setSort(s, 'name');
  assert.equal(byName.sort, 'name');
  assert.deepEqual(orderedProjects(byName, 'en-GB').map((p) => p.title), ['Avocets', 'shoot 9', 'Shoot 10']);
  assert.deepEqual(orderedProjects(setSort(s, 'created')).map((p) => p.id), ['c', 'b', 'a']);
  // Carry on is still the most recently edited, whatever the order.
  assert.equal(carryOnTarget(byName)?.id, 'a');
  // The default is not stored, an unknown order is ignored, and the order survives a reload.
  assert.equal('sort' in setSort(byName, 'edited'), false);
  assert.equal(setSort(s, 'edited'), s);
  assert.equal(setSort(s, 'size' as never), s);
  assert.equal(sanitiseProjects({ ...byName }).sort, 'name');
  assert.equal('sort' in sanitiseProjects({ ...s, sort: 'bogus' }), false);
  // Creating a shoot keeps the order and Recently deleted.
  const kept = createProject(removeProject(byName, 'c', 9), 'd', 'D', 10);
  assert.equal(kept.sort, 'name');
  assert.deepEqual(kept.deleted?.map((p) => p.id), ['c']);
});

test('covers: only small image data URLs are kept', () => {
  const s = createProject(EMPTY_PROJECTS, 'a', 'A', 1);
  assert.equal(setCover(s, 'a', 'blob:http://x/1'), s);
  assert.equal(setCover(s, 'a', `data:image/jpeg;base64,${'A'.repeat(COVER_MAX)}`), s);
  assert.equal(setCover(s, 'a', 'data:image/jpeg;base64,AAAA').projects[0].cover, 'data:image/jpeg;base64,AAAA');
});

test('storage fails soft and drops anything broken', () => {
  const store = memory();
  assert.deepEqual(readProjects(store), EMPTY_PROJECTS);
  store.setItem(PROJECTS_KEY, '{not json');
  assert.deepEqual(readProjects(store), EMPTY_PROJECTS);
  const s = createProject(EMPTY_PROJECTS, 'a', 'A', 1);
  assert.equal(writeProjects(s, store), true);
  assert.deepEqual(readProjects(store), s);
  const odd = sanitiseProjects({ projects: [{ id: 'x', title: 'X', createdAt: 1, lastUpdatedAt: 1, cover: 'javascript:alert(1)' }, { id: 7 }, { id: 'x', title: 'dupe', createdAt: 1, lastUpdatedAt: 1 }], activeId: 'missing' });
  assert.equal(odd.projects.length, 1);
  assert.equal(odd.projects[0].cover, null);
  assert.equal(odd.activeId, null);
  assert.equal(readProjects(null), EMPTY_PROJECTS);
});

test('a V3 shoot in V2 hub shape', () => {
  const s = recordSession(createProject(EMPTY_PROJECTS, 'a', 'A', 1), { photoCount: 10, picks: 4, edited: 2 }, 2);
  const project = toV2Project(s.projects[0], 'today');
  assert.equal(project.name, 'A');
  assert.equal(project.photoCount, 10);
  assert.equal(project.flaggedCount, 4);
  assert.equal(project.coverUrl, '');
  assert.deepEqual(project.progress, { shown: 10, toReview: 6, edited: 2 });
});

test('last edited reads as words', () => {
  const now = new Date(2026, 10, 30, 15).getTime();
  assert.equal(editedWhen(now - 60_000, now, 'en-GB'), 'today');
  assert.equal(editedWhen(now - 24 * 3600_000, now, 'en-GB'), 'yesterday');
  assert.match(editedWhen(now - 30 * 24 * 3600_000, now, 'en-GB'), /31 Oct 2026/);
});

test('Pro screens are off by default and only a verified flag turns them on (existing Pro flag)', () => {
  assert.equal(proScreensOn(), false);
  assert.equal(proScreensOn({}), false);
  const on: FlagSet = { cloudAssist: { default: false, rules: [{ audience: { kind: 'any' }, enabled: true }] } } as unknown as FlagSet;
  assert.equal(proScreensOn(on), true);
});

test('the first-run account line: signed out and not dismissed only', () => {
  const store = memory();
  assert.equal(accountHintWanted(null, store), true);
  assert.equal(accountHintWanted({ signedIn: true, displayName: 'Sam', initial: 'S' }, store), false);
  dismissAccountHint(store);
  assert.equal(store.getItem(ACCOUNT_HINT_KEY), '1');
  assert.equal(accountHintWanted(null, store), false);
  assert.equal(greetingName({ signedIn: true, displayName: '  Sam ', initial: 'S' }), 'Sam');
  assert.equal(greetingName({ signedIn: true, displayName: null, initial: null }), null);
  assert.equal(greetingName(null), null);
});

test('project swipe: only a clearly sideways move swipes (scrolling stays the page\'s); the card stops at Remove and settles past half', () => {
  assert.equal(swipeIntent(4, 3), null);
  assert.equal(swipeIntent(-30, 6), 'sideways');
  assert.equal(swipeIntent(-12, 20), 'scroll');
  assert.equal(swipeIntent(15, 12), 'scroll');
  assert.equal(swipeOffset(0, -40), -40);
  assert.equal(swipeOffset(0, -400), -SWIPE_REVEAL);
  assert.equal(swipeOffset(0, 60), 0);
  assert.equal(swipeOffset(-SWIPE_REVEAL, 30), -SWIPE_REVEAL + 30);
  assert.equal(swipeSettles(-SWIPE_REVEAL / 2 - 1), true);
  assert.equal(swipeSettles(-20), false);
});

test('Search projects: case and accents ignored, every word in any order, empty keeps the list', async () => {
  const { searchProjects } = await import('./projects');
  const list = [{ title: 'Café shoot, Lyon' }, { title: 'Garden birds' }, { title: 'Estuary waders 9 Nov' }];
  assert.deepEqual(searchProjects(list, 'cafe').map((p) => p.title), ['Café shoot, Lyon']);
  assert.deepEqual(searchProjects(list, '  LYON   café ').map((p) => p.title), ['Café shoot, Lyon']);
  assert.deepEqual(searchProjects(list, 'birds garden').map((p) => p.title), ['Garden birds']);
  assert.deepEqual(searchProjects(list, 'nov').map((p) => p.title), ['Estuary waders 9 Nov']);
  assert.deepEqual(searchProjects(list, 'owls'), []);
  assert.equal(searchProjects(list, '').length, 3);
});

test('removed membership is durable, scoped per project, and recoverable without changing active project', () => {
  const store = memory();
  const initial = createProject(createProject(EMPTY_PROJECTS, 'a', 'First shoot', 1), 'b', 'Second shoot', 2);
  const one = { key: 'one.jpg|102|10', name: 'one.jpg' };
  const two = { key: 'two.jpg|95|20', name: 'two.jpg' };
  let state = changeRemovedPhotos(initial, 'a', one, new Set())!;
  state = changeRemovedPhotos(state, 'a', two, new Set())!;
  assert.equal(state.activeId, 'b');
  assert.equal(state.projects.find((p) => p.id === 'b')?.removedPhotos, undefined);
  assert.equal(writeProjects(state, store), true);
  state = readProjects(store);
  assert.deepEqual(state.projects.find((p) => p.id === 'a')?.removedPhotos, [two, one]);
  state = changeRemovedPhotos(state, 'a', null, new Set([one.key]))!;
  assert.deepEqual(state.projects.find((p) => p.id === 'a')?.removedPhotos, [two]);
  state = changeRemovedPhotos(state, 'a', null, new Set([two.key]))!;
  assert.deepEqual(state.projects.find((p) => p.id === 'a')?.removedPhotos, []);
  assert.equal(changeRemovedPhotos(state, 'unknown', one, new Set()), null);
  assert.equal(changeRemovedPhotos(state, 'a', { key: '', name: 'Bad' }, new Set()), null);
});
