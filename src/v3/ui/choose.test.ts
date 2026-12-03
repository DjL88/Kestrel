/** Choose (package P4): keys, the five chips and "Your choice", sorting, grouped grid maths and the "never sets aside on its own" rule. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { V3Photo } from '../contract';
import { isYourChoice as engineIsYourChoice } from '../engine/helpers';
import { chooseKeyAction, type KeyInput } from './keys';
import { CAMERA_FILTERS, CHOOSE_CHIPS, MORE_FILTERS, cameraFilterStars, choiceSummary, filterCounts, isYourChoice, sortPhotos, visiblePhotos } from './filters';
import { classifyUpDown, moveInSections, revealTile, sectionLayout, sectionOf, sectionWindow, tileAt } from './chooseLayout';
import { cameraOf, chooseSections, editsFromKeys, editsToKeys, groupName, shootPhotos, subjectLook } from './chooseGroups';
import { pickRange } from './PickBar';
import { shootGrouping, splitAtEdit, mergeEdit, renameEdit } from '../../core/shootGroups';
import { choose } from '../../i18n/areas/v3/choose';
import { chooseDrafts } from '../../i18n/areas/v3/chooseDrafts';

const here = dirname(fileURLToPath(import.meta.url));
const ctx = { inField: false, onButton: false };
const key = (k: string, extra: Partial<KeyInput> = {}): KeyInput => ({ key: k, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra });

test('keys: P and F both keep, X sets aside, U clears, Z checks focus, Enter opens in Edit, Mod+A selects all', () => {
  assert.deepEqual(chooseKeyAction(key('p'), ctx), { type: 'decision', value: 'keep' });
  assert.deepEqual(chooseKeyAction(key('f'), ctx), { type: 'decision', value: 'keep' });
  assert.deepEqual(chooseKeyAction(key('F', { shiftKey: true }), ctx), { type: 'decision', value: 'keep' });
  assert.deepEqual(chooseKeyAction(key('x'), ctx), { type: 'decision', value: 'reject' });
  assert.deepEqual(chooseKeyAction(key('u'), ctx), { type: 'decision', value: null });
  assert.deepEqual(chooseKeyAction(key('z'), ctx), { type: 'focusCheck' });
  assert.deepEqual(chooseKeyAction(key('Enter'), ctx), { type: 'openEdit' });
  assert.deepEqual(chooseKeyAction(key(' '), ctx), { type: 'toggleLarge' });
  assert.deepEqual(chooseKeyAction(key('a', { ctrlKey: true, code: 'KeyA' }), ctx), { type: 'selectAll' });
  assert.deepEqual(chooseKeyAction(key('a', { metaKey: true, code: 'KeyA' }), ctx), { type: 'selectAll' });
  assert.equal(chooseKeyAction(key('p', { ctrlKey: true }), ctx), null, 'Ctrl+P is the browser’s');
  assert.equal(chooseKeyAction(key('Enter'), { inField: false, onButton: true }), null, 'Enter presses the focused button');
  assert.equal(chooseKeyAction(key('x'), { inField: true, onButton: false }), null, 'typing a group name never decides');
});

test('keys: stars by the physical key, so AZERTY works (Digit1 with key "&"), and 0 clears', () => {
  assert.deepEqual(chooseKeyAction(key('&', { code: 'Digit1' }), ctx), { type: 'rating', value: 1 });
  assert.deepEqual(chooseKeyAction(key('é', { code: 'Digit2' }), ctx), { type: 'rating', value: 2 });
  assert.deepEqual(chooseKeyAction(key('(', { code: 'Digit5' }), ctx), { type: 'rating', value: 5 });
  assert.deepEqual(chooseKeyAction(key('à', { code: 'Digit0' }), ctx), { type: 'rating', value: 0 });
  assert.deepEqual(chooseKeyAction(key('3', { code: 'Numpad3' }), ctx), { type: 'rating', value: 3 });
  assert.equal(chooseKeyAction(key('§', { code: 'Digit6' }), ctx), null, 'six stars do not exist');
});

type FP = Parameters<typeof visiblePhotos>[0][number] & { measures?: { score: number } | null };
const p = (id: string, extra: Partial<FP> = {}): FP => ({
  id, tier: 'good', decision: null, picked: false, groupId: id, groupRank: 0, groupSize: 1, rating: 0, exif: {}, ...extra,
});

test('filters: six chips (Picked beside Best of bursts) and a ⋯ menu; "Your choice" is keeps, stars and the camera’s rating or protect mark', () => {
  assert.deepEqual(CHOOSE_CHIPS, ['best', 'good', 'review', 'yours', 'picks', 'all']);
  assert.deepEqual(MORE_FILTERS, ['kept', 'setAside', 'undecided']);
  const photos = [
    p('kept', { decision: 'keep' }),
    p('starred', { rating: 2 }),
    p('camera', { exif: { cameraRating: 3 }, tier: 'review' }),
    p('protected', { exif: { cameraFlag: 'protected' } }),
    p('camera-reject', { exif: { cameraFlag: 'rejected' } }),
    p('camera-zero', { exif: { cameraRating: 0 } }),
    p('aside-but-rated', { decision: 'reject', exif: { cameraRating: 5 } }),
    p('plain', { tier: 'best' }),
  ];
  assert.deepEqual(visiblePhotos(photos, 'yours', false, null).map((x) => x.id), ['kept', 'starred', 'camera', 'protected']);
  const counts = filterCounts(photos);
  assert.equal(counts.yours, 4);
  assert.equal(counts.setAside, 1);
  // The camera's rating never changes the measured tier.
  assert.equal(counts.review, 1);
  assert.equal(counts.best, 1);
  assert.deepEqual(choiceSummary(photos), { total: 4, here: 2, camera: 2 });
  // The UI and the engine's pick order agree on what counts as your choice.
  for (const photo of photos) {
    const full = { decision: photo.decision, rating: photo.rating, exif: photo.exif ?? {} } as Pick<V3Photo, 'decision' | 'rating' | 'exif'>;
    assert.equal(isYourChoice(photo), engineIsYourChoice(full), photo.id);
  }
});

test('sort: shoot order, time taken, stars (yours, else the camera’s) and best first, ties in shoot order', () => {
  const photos = [
    { id: 'a', rating: 0, exif: { takenAt: 300 }, measures: { score: 40 } },
    { id: 'b', rating: 0, exif: { takenAt: 100, cameraRating: 4 }, measures: { score: 90 } },
    { id: 'c', rating: 5, exif: {}, measures: null },
    { id: 'd', rating: 0, exif: { takenAt: 200 }, measures: { score: 90 } },
  ];
  const order = (x: { id: string }) => 'abcd'.indexOf(x.id);
  assert.deepEqual(sortPhotos(photos, 'shoot', order).map((x) => x.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(sortPhotos(photos, 'time', order).map((x) => x.id), ['b', 'd', 'a', 'c'], 'no time goes last');
  assert.deepEqual(sortPhotos(photos, 'rating', order).map((x) => x.id), ['c', 'b', 'a', 'd']);
  assert.deepEqual(sortPhotos(photos, 'best', order).map((x) => x.id), ['b', 'd', 'a', 'c']);
});

test('stepper: 5 to 50, never more than the photos there are', () => {
  assert.deepEqual(pickRange(400), { low: 5, high: 50 });
  assert.deepEqual(pickRange(12), { low: 5, high: 12 });
  assert.deepEqual(pickRange(3), { low: 3, high: 3 });
  assert.deepEqual(pickRange(0), { low: 0, high: 0 });
});

const geometry = { columns: 4, tileWidth: 100, rowHeight: 150, gap: 8 } as Parameters<typeof sectionLayout>[1];

test('grouped grid: headers, rows and windowing across groups', () => {
  const layout = sectionLayout([{ id: 'g1', count: 6 }, { id: 'empty', count: 0 }, { id: 'g2', count: 3 }], geometry, 40);
  assert.equal(layout.total, 9);
  assert.equal(layout.sections.length, 2, 'an empty group takes no room');
  const [g1, g2] = layout.sections;
  assert.equal(g1.rows, 2);
  assert.equal(g1.rowsTop, 40);
  assert.equal(g2.start, 6);
  assert.ok(g2.top > g1.bottom, 'a gap between groups');
  assert.equal(sectionOf(layout, 5), 0);
  assert.equal(sectionOf(layout, 6), 1);
  assert.equal(sectionOf(layout, 99), -1);
  assert.deepEqual(tileAt(layout, 4), { top: 40 + 150, left: 0 });
  const view = sectionWindow(layout, 0, 100, 0);
  assert.equal(view.length, 1);
  assert.equal(view[0].startIndex, 0);
  assert.equal(revealTile(layout, 0, 500, 300), 0, 'the first row brings its header into view');
  // 5,000 photos in 50 groups: only a few rows are in the page.
  const big = sectionLayout(Array.from({ length: 50 }, (_, i) => ({ id: `g${i}`, count: 100 })), geometry, 40);
  const window = sectionWindow(big, 100_000, 900);
  const inPage = window.reduce((sum, w) => sum + (w.endIndex - w.startIndex), 0);
  assert.ok(inPage > 0 && inPage < 80, `rendered ${inPage}`);
});

test('grouped grid: arrows walk on screen across group headers; a short last row never traps the keyboard', () => {
  const layout = sectionLayout([{ id: 'g1', count: 6 }, { id: 'g2', count: 5 }], geometry, 40);
  assert.equal(moveInSections(layout, -1, { type: 'move', dx: 1, dy: 0 }, 3), 0);
  assert.equal(moveInSections(layout, 1, { type: 'move', dx: 0, dy: 1 }, 3), 5, 'down from column 1 to the short row');
  assert.equal(moveInSections(layout, 3, { type: 'move', dx: 0, dy: 1 }, 3), 5, 'down to the short row keeps the last photo');
  assert.equal(moveInSections(layout, 5, { type: 'move', dx: 0, dy: 1 }, 3), 7, 'down crosses into the next group');
  assert.equal(moveInSections(layout, 6, { type: 'move', dx: 0, dy: -1 }, 3), 4, 'up crosses back');
  assert.equal(moveInSections(layout, 5, { type: 'move', dx: 1, dy: 0 }, 3), 6);
  assert.equal(moveInSections(layout, 0, { type: 'last' }, 3), 10);
  assert.equal(moveInSections(layout, 10, { type: 'move', dx: 1, dy: 0 }, 3), 10);
  assert.equal(moveInSections(layout, 0, { type: 'page', direction: 1 }, 2), 6, 'two rows down crosses a header');
});

test('phone flicks: only a quick, clear up or down changes photo; sideways and slow drags do nothing', () => {
  assert.equal(classifyUpDown(4, -120, 200), 'next');
  assert.equal(classifyUpDown(-6, 90, 300), 'previous');
  assert.equal(classifyUpDown(120, 10, 200), null, 'sideways never changes or decides');
  assert.equal(classifyUpDown(80, 90, 200), null, 'diagonal is ignored');
  assert.equal(classifyUpDown(0, -20, 100), null, 'too short');
  assert.equal(classifyUpDown(0, -200, 2000), null, 'too slow');
  assert.equal(classifyUpDown(Number.NaN, -200, 100), null);
});

const v3 = (id: string, takenAt: number, extra: Partial<V3Photo> = {}): V3Photo => ({
  id, name: `${id}.jpg`, size: 1, kind: 'jpeg', stage: 'measured', exif: { takenAt }, thumbUrl: null,
  measures: { peakSharpness: 0.5, focusSharpness: null, exposure: 0.5, clippedHighlights: 0, clippedShadows: 0, noise: 1, separation: 0.5, dhash: '0', meanLab: [0.6, 0, 0], score: 50, reasons: [] },
  groupId: id, groupRank: 0, groupSize: 1, scene: 0, tier: 'good', decision: null, rating: 0, picked: false,
  edit: { status: 'none' } as V3Photo['edit'], problem: null, ...extra,
});

test('Group by: parts of the day from pauses, renamed, split and merged by the person, and nothing ever hidden', () => {
  const minute = 60_000;
  const photos = [v3('a', 0), v3('b', minute), v3('c', 2 * minute), v3('d', 60 * minute), v3('e', 61 * minute)];
  const words = { groupPart: 'Part {n}', groupSubject: 'Subject {n} (approximate)', groupNoSubject: 'No subject found', groupAll: 'All photos' };
  let edits: ReturnType<typeof splitAtEdit>[] = [];
  const group = () => shootGrouping(shootPhotos(photos, new Map()), 'parts', edits.filter((e): e is NonNullable<typeof e> => e !== null));
  assert.equal(group().groups.length, 2, 'an hour’s pause starts a new part');
  assert.deepEqual(group().groups.map((g) => groupName(g, words)), ['Part 1', 'Part 2']);
  edits.push(renameEdit(group(), group().groups[0].id, 'Ceremony'));
  assert.equal(groupName(group().groups[0], words), 'Ceremony');
  edits.push(splitAtEdit(group(), group().groups[0].id, 'c'));
  assert.equal(group().groups.length, 3);
  assert.equal(splitAtEdit(group(), group().groups[0].id, 'a'), null, 'splitting at the first photo does nothing');
  edits.push(mergeEdit(group(), group().groups[1].id, group().groups[2].id));
  assert.equal(group().groups.length, 2);
  // Sections: every shown photo lands in a section, even one the grouping has not seen yet.
  const late = v3('late', 70 * minute);
  const sections = chooseSections([...photos, late], group(), 'shoot', (x) => [...photos, late].indexOf(x));
  assert.equal(sections.reduce((n, s) => n + s.photos.length, 0), 6);
  edits = [];
  const none = shootGrouping(shootPhotos(photos, new Map()), 'none');
  assert.equal(none.groups.length, 1);
});

test('Group by Subjects: a low-confidence or empty subject is never guessed into a group', () => {
  const rgba = new Uint8ClampedArray(4 * 4 * 4).fill(200);
  assert.equal(subjectLook(null, rgba, 4, 4), null);
  const weights = new Float32Array(16).fill(1);
  const found = { weights, box: { x: 0, y: 0, w: 1, h: 0.5 }, confidence: 'low', coverage: 0.5 } as unknown as Parameters<typeof subjectLook>[0];
  assert.equal(subjectLook(found, rgba, 4, 4), null);
  const sure = { ...(found as object), confidence: 'high' } as unknown as Parameters<typeof subjectLook>[0];
  const look = subjectLook(sure, rgba, 4, 4)!;
  assert.ok(look && Math.abs(look.aspect - 2) < 1e-9 && look.coverage === 0.5);
});

/** Every non-test source file under a folder. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

test('never auto-reject: only the person’s buttons and keys call setDecision, and the engine never sets aside by itself', () => {
  const root = join(here, '..');
  const callers = sources(root).filter((file) => /\.setDecision\(/.test(readFileSync(file, 'utf8'))).map((file) => relative(root, file).replace(/\\/g, '/')).sort();
  // choiceUndo.ts puts back what the person chose (Undo, Redo); cullHistory.ts only passes a person's own decision on;
  // useSidecars.ts brings in a pick the person made in another app.
  assert.deepEqual(callers, ['ui/BurstCompare.tsx', 'ui/BurstStrip.tsx', 'ui/ChooseScreen.tsx', 'ui/Decide.tsx', 'ui/choiceUndo.ts', 'ui/cullHistory.ts', 'ui/useSidecars.ts'], 'a new caller of setDecision needs a person behind it');
  // XMP sidecars the person added bring in their own pick from another app, only where nothing is decided: never a reject.
  for (const line of readFileSync(join(here, 'useSidecars.ts'), 'utf8').split('\n').filter((l) => l.includes('.setDecision('))) {
    assert.match(line, /setDecision\([^,]+, 'keep'\)/, `a sidecar only ever brings in a pick: ${line.trim()}`);
  }
  const engine = readFileSync(join(root, 'engine', 'engine.ts'), 'utf8');
  assert.doesNotMatch(engine, /decision\s*[:=]\s*'reject'/, 'the engine never assigns a set-aside decision');
  for (const name of ['ChooseScreen.tsx', 'BurstCompare.tsx', 'BurstStrip.tsx']) {
    const screen = readFileSync(join(here, name), 'utf8');
    for (const line of screen.split('\n').filter((l) => l.includes('.setDecision('))) {
      assert.match(line, /onClick=|action\.value/, `setDecision only from a click or a key: ${name}: ${line.trim()}`);
    }
  }
});

test('words: every Choose word has a draft in every full language, with the same placeholders', () => {
  const placeholders = (s: string) => (s.match(/\{[a-z]+\}/gi) ?? []).sort().join(' ');
  for (const [code, words] of Object.entries(chooseDrafts)) {
    for (const [k, english] of Object.entries(choose)) {
      const draft = (words as Record<string, string>)[k];
      assert.ok(typeof draft === 'string' && draft.length > 0, `${code}.${k}`);
      assert.equal(placeholders(draft), placeholders(english), `${code}.${k} placeholders`);
    }
  }
});

test('group edits are stored by each file, so a reload (ids from p1 again) never puts an old rename on new photos', () => {
  const file = (id: string, name: string, takenAt: number) => ({ id, name, size: 1000, exif: { takenAt } }) as unknown as V3Photo;
  const before = [file('p1', 'puffin-1.jpg', 1), file('p2', 'puffin-2.jpg', 2)];
  const stored = editsToKeys([
    { op: 'rename', by: 'parts', anchor: 'p1', name: 'Puffins' },
    { op: 'split', by: 'parts', anchor: 'p1', photoIds: ['p2'] },
  ], before);
  // A new shoot after a reload: p1 and p2 are other files now; nothing applies to them.
  const other = [file('p1', 'wedding-1.jpg', 9), file('p2', 'wedding-2.jpg', 10)];
  assert.deepEqual(editsFromKeys(stored, other), []);
  // The same files in a different order get the edits on the right photos.
  const again = [file('p1', 'puffin-2.jpg', 2), file('p2', 'puffin-1.jpg', 1)];
  assert.deepEqual(editsFromKeys(stored, again), [
    { op: 'rename', by: 'parts', anchor: 'p2', name: 'Puffins' },
    { op: 'split', by: 'parts', anchor: 'p2', photoIds: ['p1'] },
  ]);
});

test('Choose names kind groups in words: a kind, a species (plural in English), or a kind with a count', async () => {
  const { autoGrouping } = await import('../../core/shootGroups');
  const { groupName, subjectOf } = await import('./chooseGroups');
  const { groupWords, pluralSpecies } = await import('./subjectWords');
  const words = groupWords();
  const one = autoGrouping([{ id: 'a', order: 0, kind: 'bird', sureSpecies: 'Atlantic Puffin' }], 'subjects').groups[0];
  assert.equal(groupName(one, words, pluralSpecies), 'Atlantic Puffins');
  const many = autoGrouping([{ id: 'a', order: 0, kind: 'bird', sureSpecies: 'Atlantic Puffin' }, { id: 'b', order: 1, kind: 'bird', sureSpecies: 'Razorbill' }, { id: 'c', order: 2, kind: 'bird', sureSpecies: 'Shag' }], 'subjects').groups[0];
  assert.equal(groupName(many, words, pluralSpecies), 'Birds · 3 kinds');
  const plane = autoGrouping([{ id: 'a', order: 0, kind: 'aircraft' }], 'subjects').groups[0];
  assert.equal(groupName(plane, words, pluralSpecies), 'Aircraft');
  // A "may be" species never names a group; an unknown kind is not guessed.
  assert.deepEqual(subjectOf({ found: { labels: ['bird'], kind: 'bird', species: { common: 'Shag', scientific: 'x', share: 0.7 }, subject: null } }), { kind: 'bird', sureSpecies: null });
  assert.deepEqual(subjectOf({ found: { labels: [], kind: 'unheard-of', species: null, subject: null } }), { kind: null, sureSpecies: null });
  assert.deepEqual(subjectOf({}), { kind: null, sureSpecies: null });
});

test('in-camera rating filters: ★N means N stars or more from the file; the reject mark is its own filter; unknown matches none', () => {
  assert.deepEqual(CAMERA_FILTERS, ['camera1', 'camera2', 'camera3', 'camera4', 'camera5', 'cameraRejected']);
  assert.equal(cameraFilterStars('camera3'), 3);
  const photos = [
    p('none'), p('one', { exif: { cameraRating: 1 } }), p('three', { exif: { cameraRating: 3 } }), p('five', { exif: { cameraRating: 5 } }),
    p('zero', { exif: { cameraRating: 0 } }), p('rejected', { exif: { cameraFlag: 'rejected' } }), p('mine', { rating: 4 }),
  ];
  const ids = (filter: Parameters<typeof visiblePhotos>[1]) => visiblePhotos(photos, filter, false, null).map((x) => x.id);
  assert.deepEqual(ids('camera1'), ['one', 'three', 'five']);
  assert.deepEqual(ids('camera3'), ['three', 'five']);
  assert.deepEqual(ids('camera5'), ['five']);
  assert.deepEqual(ids('cameraRejected'), ['rejected']);
  assert.equal(filterCounts(photos).camera1, 3);
  assert.deepEqual(ids('picks'), []);
});

test('camera and lens from the file: make and model joined once, nothing guessed when the file says nothing', () => {
  const at = (exif: V3Photo['exif']) => cameraOf({ exif });
  assert.deepEqual(at({ make: 'NIKON CORPORATION', model: 'NIKON Z 9', lens: 'NIKKOR Z 800mm f/6.3 VR S' }), { camera: 'NIKON Z 9', lens: 'NIKKOR Z 800mm f/6.3 VR S' });
  assert.deepEqual(at({ make: 'SONY', model: 'ILCE-1' }), { camera: 'SONY ILCE-1' });
  assert.deepEqual(at({ make: 'Canon', model: 'Canon EOS R5' }), { camera: 'Canon EOS R5' });
  assert.deepEqual(at({}), {});
});


test('folded bursts keep the best matching subject or client pick, even when the selected cover does not match', () => {
  const photos = [
    p('cover', { groupId: 'burst', groupSize: 4, groupRank: 0 }),
    p('bird', { groupId: 'burst', groupSize: 4, groupRank: 1 }),
    p('client-bird', { groupId: 'burst', groupSize: 4, groupRank: 2, picked: true }),
    p('other-client-bird', { groupId: 'burst', groupSize: 4, groupRank: 3 }),
    p('single'),
  ];
  const birds = new Set(['bird', 'client-bird', 'other-client-bird']);
  const client = new Set(['client-bird', 'other-client-bird', 'single']);
  const ids = (list: FP[]) => list.map((photo) => photo.id);
  assert.deepEqual(ids(visiblePhotos(photos, 'all', true, null, 'cover', (p) => birds.has(p.id))), ['bird']);
  const both = (p: FP) => birds.has(p.id) && client.has(p.id);
  assert.deepEqual(ids(visiblePhotos(photos, 'all', true, null, 'cover', both)), ['client-bird']);
  assert.deepEqual(ids(visiblePhotos(photos, 'all', true, null, 'other-client-bird', both)), ['other-client-bird'],
    'a matching selected frame remains the representative');
  assert.deepEqual(ids(visiblePhotos(photos, 'picks', true, null, 'cover', both)), ['client-bird']);
  assert.deepEqual(ids(visiblePhotos(photos, 'all', true, 'burst', 'cover', both)), ['client-bird', 'other-client-bird']);
  assert.deepEqual(ids(visiblePhotos(photos, 'all', false, null, 'cover', both)), ['client-bird', 'other-client-bird']);
  assert.deepEqual(ids(visiblePhotos(photos, 'all', true, null, null, () => false)), []);
  assert.deepEqual(ids(visiblePhotos(photos, 'all', true, null)), ['cover', 'single'], 'clearing filters restores every burst');
});
