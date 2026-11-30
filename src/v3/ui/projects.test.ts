import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COVER_MAX, EMPTY_PROJECTS, PROJECTS_KEY, carryOnTarget, createProject, editedWhen, openAction, orderedProjects, readProjects, recordSession,
  removeProject, renameProject, sanitiseProjects, setActive, setCover, toV2Project, writeProjects,
} from './projects';
import { ACCOUNT_HINT_KEY, accountHintWanted, dismissAccountHint, greetingName, proScreensOn } from './account';
import type { FlagSet } from '../../core/featureFlags';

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

test('rename trims and ignores blanks; remove takes it off the list and clears the active shoot', () => {
  let s = createProject(EMPTY_PROJECTS, 'a', 'A', 1);
  s = renameProject(s, 'a', '  Kestrels at dusk ', 5);
  assert.equal(s.projects[0].title, 'Kestrels at dusk');
  assert.equal(renameProject(s, 'a', '   ', 6), s);
  s = removeProject(s, 'a');
  assert.deepEqual(s, EMPTY_PROJECTS);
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
