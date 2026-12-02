import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoGrouping, groupLabel, mergeEdit, partsOfDay, readGroupEdits, renameEdit, SHOOT_GROUP_WORDS_EN, shootGrouping, splitAtEdit,
  splitOffEdit, subjectGroups, type GroupEdit, type ShootPhoto,
} from './shootGroups';

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 29, 13, 0, 0);
const warm: [number, number, number] = [0.7, 0.03, 0.06];
const cool: [number, number, number] = [0.6, -0.02, -0.06];

/** A wedding: ceremony (10 photos), signing 30 min later (6), cake cutting 2 h later (8), a shot every 20 s. */
function wedding(extra = 0): ShootPhoto[] {
  const photos: ShootPhoto[] = [];
  let order = 0;
  const run = (start: number, n: number, lab: [number, number, number], prefix: string) => {
    for (let i = 0; i < n; i += 1) photos.push({ id: `${prefix}${i}`, order: order++, takenAt: start + i * 20_000, meanLab: lab });
  };
  run(T0, 10 + extra, warm, 'c');
  run(T0 + 30 * MIN, 6, warm, 's');
  run(T0 + 150 * MIN, 8, cool, 'k');
  return photos;
}

test('parts of the day: long pauses split, short ones do not', () => {
  assert.deepEqual(partsOfDay(wedding()).map((p) => p.length), [10, 6, 8]);
  // Shuffled import order: capture time decides.
  assert.deepEqual(partsOfDay([...wedding()].reverse()).map((p) => p[0]), ['c0', 's0', 'k0']);
});

test('a change of light and colour after a few minutes starts a part; one odd frame or a short pause does not', () => {
  const photos: ShootPhoto[] = [];
  for (let i = 0; i < 10; i += 1) photos.push({ id: `a${i}`, order: i, takenAt: T0 + i * 10_000, meanLab: warm });
  for (let i = 0; i < 10; i += 1) photos.push({ id: `b${i}`, order: 10 + i, takenAt: T0 + 100_000 + 5 * MIN + i * 10_000, meanLab: cool });
  assert.deepEqual(partsOfDay(photos).map((p) => p.length), [10, 10]);
  const short = photos.map((p, i) => ({ ...p, takenAt: T0 + i * 10_000 }));
  assert.deepEqual(partsOfDay(short).map((p) => p.length), [20], 'no pause: one part');
  const same = photos.map((p) => ({ ...p, meanLab: warm }));
  assert.deepEqual(partsOfDay(same).map((p) => p.length), [20], 'a 5-minute pause with the same light: one part');
});

test('photos with no capture time keep their order and never start a part alone', () => {
  const photos: ShootPhoto[] = [{ id: 'x', order: 0 }, { id: 'y', order: 1 }, { id: 'z', order: 2 }];
  assert.deepEqual(partsOfDay(photos), [['x', 'y', 'z']]);
});

test('subjects: alike subjects share a group, labelled approximate; no subject is its own group, never guessed', () => {
  const kite = { meanLab: [0.55, 0.08, 0.07] as const, aspect: 1.8, coverage: 0.05 };
  const swan = { meanLab: [0.92, -0.01, 0.01] as const, aspect: 1.4, coverage: 0.12 };
  const photos: ShootPhoto[] = [
    { id: 'k1', order: 0, subject: kite }, { id: 's1', order: 1, subject: swan }, { id: 'k2', order: 2, subject: { ...kite, coverage: 0.06 } },
    { id: 'n1', order: 3, subject: null }, { id: 'k3', order: 4, subject: { ...kite, meanLab: [0.56, 0.07, 0.07] } },
  ];
  const { groups, noSubject } = subjectGroups(photos);
  assert.deepEqual(groups, [['k1', 'k2', 'k3'], ['s1']]);
  assert.deepEqual(noSubject, ['n1']);
  const grouping = autoGrouping(photos, 'subjects');
  assert.deepEqual(grouping.groups.map((g) => [g.defaultKey, g.approximate]), [['groupSubject', true], ['groupSubject', true], ['groupNoSubject', false]]);
  assert.equal(groupLabel(grouping.groups[0]), 'Subject 1 (approximate)');
});

test('none is one group of everything', () => {
  const grouping = autoGrouping(wedding(), 'none');
  assert.equal(grouping.groups.length, 1);
  assert.equal(grouping.groups[0].photoIds.length, 24);
  assert.equal(groupLabel(grouping.groups[0]), 'All photos');
});

test('rename, split and merge survive a regroup when more photos arrive', () => {
  let edits: GroupEdit[] = [];
  let grouping = shootGrouping(wedding(), 'parts', edits);
  edits.push(renameEdit(grouping, grouping.groups[0].id, '  Ceremony  ')!);
  edits.push(renameEdit(grouping, grouping.groups[1].id, 'Signing')!);
  grouping = shootGrouping(wedding(), 'parts', edits);
  // Split the cake cutting into "cake" and "first dance" at its fifth photo, and name the new part.
  edits.push(splitAtEdit(grouping, grouping.groups[2].id, 'k4')!);
  grouping = shootGrouping(wedding(), 'parts', edits);
  assert.deepEqual(grouping.groups.map((g) => g.photoIds.length), [10, 6, 4, 4]);
  edits.push(renameEdit(grouping, grouping.groups[2].id, 'Cake cutting')!);
  edits.push(renameEdit(grouping, grouping.groups[3].id, 'First dance')!);
  // Three more ceremony photos arrive: names and the split are kept.
  grouping = shootGrouping(wedding(3), 'parts', readGroupEdits(JSON.parse(JSON.stringify(edits))));
  assert.deepEqual(grouping.groups.map((g) => groupLabel(g)), ['Ceremony', 'Signing', 'Cake cutting', 'First dance']);
  assert.equal(grouping.groups[0].photoIds.length, 13);
  // Merge the signing into the ceremony: the ceremony keeps its name, in time order.
  edits.push(mergeEdit(grouping, grouping.groups[1].id, grouping.groups[0].id)!);
  grouping = shootGrouping(wedding(3), 'parts', edits);
  assert.deepEqual(grouping.groups.map((g) => groupLabel(g)), ['Ceremony', 'Cake cutting', 'First dance']);
  assert.equal(grouping.groups[0].photoIds.at(-1), 's5');
  assert.equal(grouping.groups[0].endAt, T0 + 30 * MIN + 5 * 20_000);
});

test('default numbers follow the final order; split off chosen photos', () => {
  let grouping = shootGrouping(wedding(), 'parts');
  const edit = splitOffEdit(grouping, grouping.groups[0].id, ['c8', 'c9'])!;
  grouping = shootGrouping(wedding(), 'parts', [edit]);
  assert.deepEqual(grouping.groups.map((g) => groupLabel(g)), ['Part 1', 'Part 2', 'Part 3', 'Part 4']);
  assert.equal(splitOffEdit(grouping, grouping.groups[0].id, grouping.groups[0].photoIds), null, 'a split must leave something behind');
  assert.equal(splitAtEdit(grouping, grouping.groups[0].id, 'c0'), null, 'splitting at the first photo changes nothing');
});

test('edits for another grouping, or for photos that are gone, are skipped', () => {
  const edits: GroupEdit[] = [
    { op: 'rename', by: 'subjects', anchor: 'c0', name: 'Kites' },
    { op: 'rename', by: 'parts', anchor: 'gone', name: 'Nothing' },
    { op: 'merge', by: 'parts', anchor: 'c0', into: 'gone' },
  ];
  const grouping = shootGrouping(wedding(), 'parts', edits);
  assert.deepEqual(grouping.groups.map((g) => g.name), [null, null, null]);
  assert.deepEqual(readGroupEdits([null, { op: 'rename' }, { op: 'split', by: 'parts', anchor: 'a', photoIds: [1] }, ...edits]).length, 3);
});

test('drafts are British English and never claim recognition', () => {
  assert.match(SHOOT_GROUP_WORDS_EN.groupBySubjectsHint, /nothing is recognised/);
});

test('subjects: labelled kinds first (a sure species names its group), look-alikes of the rest stay approximate', () => {
  const lab = [0.5, 0.1, 0.1] as const;
  const photos: ShootPhoto[] = [
    { id: 'a', order: 0, kind: 'bird', sureSpecies: 'Atlantic Puffin' },
    { id: 'b', order: 1, kind: 'bird', sureSpecies: null },
    { id: 'c', order: 2, kind: 'bird', sureSpecies: 'Atlantic Puffin' },
    { id: 'd', order: 3, kind: 'aircraft' },
    { id: 'e', order: 4, subject: { meanLab: lab, aspect: 1.5, coverage: 0.1 } },
    { id: 'f', order: 5 },
  ];
  const grouping = autoGrouping(photos, 'subjects');
  assert.deepEqual(grouping.groups.map((g) => g.photoIds), [['a', 'b', 'c'], ['d'], ['e'], ['f']]);
  assert.deepEqual(grouping.groups.map((g) => g.defaultKey), ['groupKind', 'groupKind', 'groupSubject', 'groupNoSubject']);
  // One bird has no sure species: the group says the agreeing name and how many carry it (lead's decision, 1 Dec 2026).
  assert.deepEqual(grouping.groups[0].kindName, { form: 'named', kind: 'bird', species: 'Atlantic Puffin', named: 2, count: 3 });
  assert.equal(groupLabel(grouping.groups[0]), 'Atlantic Puffin · named on 2 of 3', 'never the bare name for a partly named group');
  assert.equal(grouping.groups[0].approximate, false);
  assert.equal(grouping.groups[2].approximate, true, 'look-alike groups stay approximate');
  const puffins = autoGrouping(photos.filter((p) => p.id !== 'b'), 'subjects');
  assert.deepEqual(puffins.groups[0].kindName, { form: 'species', kind: 'bird', species: 'Atlantic Puffin' });
  assert.equal(groupLabel(puffins.groups[0]), 'Atlantic Puffin');
  // Two sure species: "Birds · 2 kinds" (the caller words it).
  const two = autoGrouping([...photos, { id: 'g', order: 6, kind: 'bird', sureSpecies: 'Razorbill' }], 'subjects');
  assert.deepEqual(two.groups[0].kindName, { form: 'kinds', kind: 'bird', count: 2 });
  // A rename survives.
  const renamed = shootGrouping(photos, 'subjects', [renameEdit(grouping, grouping.groups[1].id, 'Airshow')!]);
  assert.equal(renamed.groups[1].name, 'Airshow');
});

test('camera and lens: one group per body or lens the files name, most photos first; unnamed files in one "not known" group', () => {
  const photos: ShootPhoto[] = [
    { id: 'a', order: 0, takenAt: 1000, camera: 'NIKON Z 9', lens: '800mm' },
    { id: 'b', order: 1, takenAt: 2000, camera: 'NIKON Z 8', lens: '800mm' },
    { id: 'c', order: 2, takenAt: 3000, camera: 'NIKON Z 9', lens: '24-120mm' },
    { id: 'd', order: 3, takenAt: 4000 },
  ];
  const byCamera = shootGrouping(photos, 'camera');
  assert.deepEqual(byCamera.groups.map((g) => [g.label ?? g.defaultKey, g.photoIds]), [
    ['NIKON Z 9', ['a', 'c']], ['NIKON Z 8', ['b']], ['groupNoCamera', ['d']],
  ]);
  const byLens = shootGrouping(photos, 'lens');
  assert.deepEqual(byLens.groups.map((g) => [g.label ?? g.defaultKey, g.photoIds]), [
    ['800mm', ['a', 'b']], ['24-120mm', ['c']], ['groupNoLens', ['d']],
  ]);
  // The person's own name still wins over the file's.
  const renamed = shootGrouping(photos, 'camera', [renameEdit(byCamera, byCamera.groups[0].id, 'Main body')!]);
  assert.equal(renamed.groups[0].name, 'Main body');
  assert.deepEqual(readGroupEdits([{ op: 'rename', by: 'lens', anchor: 'a', name: 'Long lens' }]), [{ op: 'rename', by: 'lens', anchor: 'a', name: 'Long lens' }]);
});
