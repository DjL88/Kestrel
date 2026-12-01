/** Choose: V2's culling refinements back, simpler: Undo/Redo of decisions, Search, Stars, Undecided, N and Move on. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Decision, V3Engine, V3Photo } from '../contract';
import {
  CULL_HISTORY_LIMIT, EMPTY_CULL_HISTORY, applyStep, cullStateOf, historyFor, keepLive, recordStep, recordingEngine, saveHistoryFor, takeRedo, takeUndo,
  type CullStep,
} from './cullHistory';
import { CHOOSE_FILTERS, MORE_FILTERS, STAR_FILTERS, filterCounts, matchesFilter, nextUndecided, photoStars, searchPhotos, sortPhotos } from './filters';
import { chooseKeyAction, type KeyInput } from './keys';
import { V3_COMMANDS, FROM_V2, chordsFor } from './input/commands';
import { chooseParity } from '../../i18n/areas/v3/chooseParity';
import { chooseParityDrafts } from '../../i18n/areas/v3/chooseParityDrafts';
import { v3TextFor } from '../../i18n/areas/v3/index';

type P = Pick<V3Photo, 'id' | 'name' | 'tier' | 'decision' | 'picked' | 'groupId' | 'groupRank' | 'groupSize' | 'rating'> & { exif: V3Photo['exif'] };
const photo = (id: string, extra: Partial<P> = {}): P => ({
  id, name: `${id}.nef`, tier: 'good', decision: null, picked: false, groupId: id, groupRank: 0, groupSize: 1, rating: 0, exif: {}, ...extra,
});

/** A tiny engine with only what decisions need, behaving like engine.ts (Set aside unpicks). */
function fakeEngine(photos: P[]) {
  const calls: string[] = [];
  const find = (id: string) => photos.find((p) => p.id === id)!;
  const engine = {
    snapshot: () => ({ photos }),
    setDecision: (id: string, decision: V3Decision) => {
      calls.push(`decision ${id} ${decision}`);
      const p = find(id); p.decision = decision; if (decision === 'reject') p.picked = false;
    },
    setRating: (id: string, rating: number) => { calls.push(`rating ${id} ${rating}`); find(id).rating = rating; },
    setPicked: (id: string, picked: boolean) => { calls.push(`picked ${id} ${picked}`); find(id).picked = picked; },
    screenPreview: () => undefined,
  };
  return { engine: engine as unknown as V3Engine, calls, find };
}

test('cull undo: one decision is one step; Undo puts it back, Redo does it again; a new decision clears Redo', () => {
  const photos = [photo('a'), photo('b')];
  const { engine, find } = fakeEngine(photos);
  let history = EMPTY_CULL_HISTORY;
  const cull = recordingEngine(engine, (step) => { history = recordStep(history, step); });
  cull.setDecision('a', 'keep');
  assert.equal(find('a').decision, 'keep');
  assert.equal(history.undo.length, 1);

  const undone = takeUndo(history)!;
  history = undone.history;
  applyStep(engine, undone.step, false, (id) => cullStateOf(find(id)));
  assert.equal(find('a').decision, null);
  assert.equal(history.redo.length, 1);

  const redone = takeRedo(history)!;
  history = redone.history;
  applyStep(engine, redone.step, true, (id) => cullStateOf(find(id)));
  assert.equal(find('a').decision, 'keep');

  history = takeUndo(history)!.history;
  cull.setDecision('b', 'reject');
  assert.equal(history.redo.length, 0, 'a new decision clears Redo, as everywhere else');
  assert.equal(takeUndo(EMPTY_CULL_HISTORY), null);
  assert.equal(takeRedo(EMPTY_CULL_HISTORY), null);
});

test('cull undo: a decision on every ticked photo is ONE step; unchanged photos are left out', () => {
  const photos = [photo('a'), photo('b', { decision: 'keep' }), photo('c')];
  const { engine, find } = fakeEngine(photos);
  let steps: CullStep[] = [];
  let history = EMPTY_CULL_HISTORY;
  const cull = recordingEngine(engine, (step) => { steps.push(step); history = recordStep(history, step); });
  cull.group(() => { for (const id of ['a', 'b', 'c']) cull.setDecision(id, 'keep'); });
  assert.equal(steps.length, 1);
  assert.equal(history.undo.length, 1);
  assert.deepEqual(history.undo[0].changes.map((c) => c.id), ['a', 'c'], 'b was already kept');
  const undone = takeUndo(history)!;
  applyStep(engine, undone.step, false, (id) => cullStateOf(find(id)));
  assert.deepEqual(photos.map((p) => p.decision), [null, 'keep', null]);
  steps = [];
  cull.group(() => undefined);
  assert.equal(steps.length, 0, 'an empty group is no step');
});

test('cull undo: Undo of Set aside puts the pick back that Set aside took away; stars undo too', () => {
  const photos = [photo('a', { picked: true, rating: 2 })];
  const { engine, find, calls } = fakeEngine(photos);
  let history = EMPTY_CULL_HISTORY;
  const cull = recordingEngine(engine, (step) => { history = recordStep(history, step); });
  cull.setDecision('a', 'reject');
  assert.equal(find('a').picked, false);
  cull.setRating('a', 5);
  let taken = takeUndo(history)!; history = taken.history;
  applyStep(engine, taken.step, false, (id) => cullStateOf(find(id)));
  assert.equal(find('a').rating, 2);
  taken = takeUndo(history)!; history = taken.history;
  calls.length = 0;
  applyStep(engine, taken.step, false, (id) => cullStateOf(find(id)));
  assert.equal(find('a').decision, null);
  assert.equal(find('a').picked, true, 'the pick is back');
  assert.deepEqual(calls, ['decision a null', 'picked a true']);
});

test('cull undo: 200 steps kept, as V2; the history lasts for the session per engine', () => {
  let history = EMPTY_CULL_HISTORY;
  for (let i = 0; i < CULL_HISTORY_LIMIT + 20; i += 1) {
    history = recordStep(history, { changes: [{ id: `p${i}`, before: { decision: null, rating: 0, picked: false }, after: { decision: 'keep', rating: 0, picked: false } }] });
  }
  assert.equal(history.undo.length, CULL_HISTORY_LIMIT);
  assert.equal(history.undo[0].changes[0].id, 'p20');
  const engine = {};
  assert.equal(historyFor(engine), EMPTY_CULL_HISTORY);
  saveHistoryFor(engine, history);
  assert.equal(historyFor(engine), history);
});

test('cull undo: after the photos are cleared (another project), old steps are dropped, never "undone"', () => {
  const photos = [photo('a'), photo('b')];
  const { engine } = fakeEngine(photos);
  let history = EMPTY_CULL_HISTORY;
  const cull = recordingEngine(engine, (step) => { history = recordStep(history, step); });
  cull.setDecision('a', 'keep');
  cull.group(() => { cull.setDecision('a', 'reject'); cull.setDecision('b', 'keep'); });
  const redone = takeUndo(history)!.history; // one step on Redo too
  // A new project: ids are never reused, so no old step names a photo here.
  assert.deepEqual(keepLive(history, new Set(['p9'])), EMPTY_CULL_HISTORY);
  assert.equal(takeUndo(keepLive(history, new Set(['p9']))), null);
  assert.equal(takeRedo(keepLive(redone, new Set(['p9']))), null);
  // A step that lost some photos keeps the rest, so the count said is the count changed.
  const onlyB = keepLive(history, new Set(['b']));
  assert.equal(onlyB.undo.length, 1);
  assert.deepEqual(onlyB.undo[0].changes.map((c) => c.id), ['b']);
  // Nothing gone: the same history back, unchanged.
  assert.equal(keepLive(history, new Set(['a', 'b'])), history);
});

test('cull undo: the recording engine passes everything else straight through', () => {
  const { engine } = fakeEngine([photo('a')]);
  const cull = recordingEngine(engine, () => undefined);
  assert.equal(cull.snapshot, engine.snapshot);
  assert.equal(cull.screenPreview, engine.screenPreview);
});

test('stars filter: at least N stars, your own, else the camera\'s; Undecided is no Keep or Set aside yet', () => {
  assert.deepEqual(STAR_FILTERS, ['stars1', 'stars2', 'stars3', 'stars4', 'stars5']);
  assert.deepEqual(MORE_FILTERS, ['kept', 'setAside', 'undecided']);
  for (const f of [...STAR_FILTERS, 'undecided' as const]) assert.ok(CHOOSE_FILTERS.includes(f));
  const yours3 = photo('y', { rating: 3, exif: { cameraRating: 5 } });
  const camera4 = photo('c', { exif: { cameraRating: 4 } });
  const none = photo('n');
  assert.equal(photoStars(yours3), 3, 'your own stars win over the camera\'s');
  assert.equal(photoStars(camera4), 4);
  assert.ok(matchesFilter(yours3, 'stars3'));
  assert.ok(!matchesFilter(yours3, 'stars4'));
  assert.ok(matchesFilter(camera4, 'stars4'));
  assert.ok(!matchesFilter(none, 'stars1'));
  assert.ok(matchesFilter(none, 'undecided'));
  assert.ok(!matchesFilter(photo('k', { decision: 'keep' }), 'undecided'));
  assert.ok(!matchesFilter(photo('r', { decision: 'reject' }), 'undecided'));
  const counts = filterCounts([yours3, camera4, none]);
  assert.equal(counts.stars1, 2);
  assert.equal(counts.stars4, 1);
  assert.equal(counts.undecided, 3);
  // The Stars sort and the Stars filter use the same rule.
  assert.deepEqual(sortPhotos([none, yours3, camera4], 'rating', (p) => [none, yours3, camera4].indexOf(p)).map((p) => p.id), ['c', 'y', 'n']);
});

test('search: file name, camera and lens; every word, else the closest said as such; blank is no search', () => {
  const photos = [
    photo('a', { name: 'DSC_0001.NEF', exif: { make: 'NIKON CORPORATION', model: 'NIKON Z 8', lens: 'NIKKOR Z 600mm f/6.3 VR S' } }),
    photo('b', { name: 'DSC_0002.NEF', exif: { make: 'NIKON CORPORATION', model: 'NIKON Z 8', lens: 'NIKKOR Z 24-120mm f/4 S' } }),
    photo('c', { name: 'IMG_1234.CR3', exif: { make: 'Canon', model: 'Canon EOS R5' } }),
  ];
  assert.equal(searchPhotos(photos, ''), null);
  assert.equal(searchPhotos(photos, '   '), null);
  assert.deepEqual([...searchPhotos(photos, 'z 8')!.ids].sort(), ['a', 'b']);
  const closest = searchPhotos(photos, 'z8 600mm')!;
  assert.deepEqual([...closest.ids], ['a'], '"z8" is in no photo, so the photos with "600mm" are offered...');
  assert.equal(closest.partial, true, '...and that is said, never a silent guess');
  assert.deepEqual(closest.partialTerms, ['600mm']);
  assert.deepEqual([...searchPhotos(photos, 'nikon 600mm')!.ids], ['a']);
  assert.deepEqual([...searchPhotos(photos, 'dsc_0002')!.ids], ['b'], 'file name, as typed');
  assert.deepEqual([...searchPhotos(photos, 'canon')!.ids], ['c']);
  const partial = searchPhotos(photos, 'canon 600mm')!;
  assert.equal(partial.partial, true, 'none holds both words, and that is said');
  assert.deepEqual([...partial.ids].sort(), ['a', 'c']);
  const nothing = searchPhotos(photos, 'sony')!;
  assert.equal(nothing.ids.size, 0);
  assert.equal(nothing.partial, false);
});

test('next undecided (V2\'s nextToReview): skips decided photos, never wraps round', () => {
  const shown = [photo('a', { decision: 'keep' }), photo('b'), photo('c', { decision: 'reject' }), photo('d')];
  assert.equal(nextUndecided(shown, 'a', 1)?.id, 'b');
  assert.equal(nextUndecided(shown, 'b', 1)?.id, 'd');
  assert.equal(nextUndecided(shown, 'd', 1), null);
  assert.equal(nextUndecided(shown, 'd', -1)?.id, 'b');
  assert.equal(nextUndecided(shown, 'b', -1), null);
  assert.equal(nextUndecided(shown, null, 1)?.id, 'b');
});

const key = (k: string, extra: Partial<KeyInput> = {}): KeyInput => ({ key: k, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra });

test('keys: Ctrl/Cmd+F goes to Search; N and Shift+N are commands (key sheet, V2\'s map); Undo and Redo are Mod+Z', () => {
  const ctx = { inField: false, onButton: false };
  assert.deepEqual(chooseKeyAction(key('f', { ctrlKey: true, code: 'KeyF' }), ctx), { type: 'search' });
  assert.deepEqual(chooseKeyAction(key('f', { metaKey: true, code: 'KeyF' }), ctx), { type: 'search' });
  assert.equal(chooseKeyAction(key('f', { ctrlKey: true, code: 'KeyF' }), { inField: true, onButton: false }), null);
  assert.deepEqual(chooseKeyAction(key('f'), ctx), { type: 'decision', value: 'keep' }, 'plain F still keeps');
  assert.equal(chooseKeyAction(key('n'), ctx), null, 'N is the registered command, not a Choose key');
  assert.deepEqual(chordsFor('photo.nextToReview', false), ['KeyN']);
  assert.deepEqual(chordsFor('photo.prevToReview', true), ['Shift+KeyN']);
  assert.deepEqual(chordsFor('edit.undo', false), ['Mod+KeyZ']);
  assert.equal(FROM_V2['photo.nextToReview'], 'photo.nextToReview');
  // No other command takes N.
  assert.equal(V3_COMMANDS.filter((c) => c.chords.includes('KeyN')).length, 1);
});

const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('words: every full language drafts every new Choose word with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(chooseParityDrafts)) {
    for (const [name, source] of Object.entries(chooseParity)) {
      const draft = (words as Record<string, string>)[name];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${name} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${name} keeps the placeholders of "${source}"`);
    }
  }
  const fr = v3TextFor('fr') as unknown as Record<string, string>;
  assert.equal(fr.chSearchLabel, 'Rechercher');
  assert.equal((v3TextFor('en-US') as unknown as Record<string, string>).chFilterUndecided, 'Undecided');
});
