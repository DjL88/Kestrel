import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addShape, applyFinish, cleanPhotoShare, commit, duplicateShape, finishOf, hasOverlay, newShareDoc, photoShare, redo, removeShape, scopeCount, setOverride, setSelected,
  setVersion, shareOutputs, startHistory, undo, DEFAULT_FINISH, type ShareFinish,
} from './shareDoc';

const white = (f: ShareFinish): ShareFinish => ({ ...f, border: { kind: 'warmWhite', width: 4 } });

test('Share starts with Your frame only, ticked, the same on every photo (owner: no Instagram 4:5 until added)', () => {
  const doc = newShareDoc();
  const p = photoShare(doc, 'a');
  assert.deepEqual(p.shapes.map((s) => s.id), ['frame']);
  assert.deepEqual(p.selected, ['frame']);
  assert.deepEqual(photoShare(doc, 'b').shapes, p.shapes);
});

/** The starting doc with Instagram 4:5 added on every photo, as "+ Add a shape" does. */
const with45 = () => addShape(newShareDoc(), 'a', 'ig45', undefined, true, ['a', 'b']);

test('Apply to: selected shapes, all shapes of this photo, or every photo including ones not opened yet', () => {
  let doc = addShape(with45(), 'a', 'ig11', undefined, false);
  doc = setSelected(doc, 'a', 'ig45', false);
  doc = applyFinish(doc, 'a', 'frame', 'selected', white, [], ['ig45', 'ig11', 'ig11', 'unknown']);
  let p = photoShare(doc, 'a');
  assert.equal(finishOf(p, 'ig45').border.kind, 'warmWhite');
  assert.equal(finishOf(p, 'ig11').border.kind, 'warmWhite');
  assert.equal(finishOf(p, 'frame').border.kind, 'none', 'a Save tick does not make an edit target');
  assert.deepEqual(p.selected, ['frame', 'ig11'], 'an unticked frame can be edited without re-ticking it');
  assert.equal(scopeCount(doc, 'a', 'selected', ['a', 'b'], ['ig45', 'ig11', 'ig11', 'unknown'], 'frame'), 2);
  assert.equal(scopeCount(doc, 'a', 'selected', ['a', 'b'], ['deleted'], 'frame'), 1);
  const fallback = photoShare(applyFinish(doc, 'a', 'frame', 'selected', white, [], ['deleted']), 'a');
  assert.equal(finishOf(fallback, 'frame').border.kind, 'warmWhite', 'with no selected format, the focused format is edited');
  assert.equal(scopeCount(doc, 'a', 'selected', [], [], null), 0);

  doc = applyFinish(with45(), 'a', null, 'all-shapes', white);
  p = photoShare(doc, 'a');
  assert.ok(p.shapes.every((s) => finishOf(p, s.id).border.kind === 'warmWhite'));
  assert.equal(finishOf(photoShare(doc, 'b'), 'frame').border.kind, 'none', 'other photos untouched');

  doc = applyFinish(newShareDoc(), 'a', null, 'all-photos', white, ['a', 'b']);
  for (const id of ['a', 'b', 'never-opened']) {
    const q = photoShare(doc, id);
    assert.ok(q.shapes.every((s) => finishOf(q, s.id).border.kind === 'warmWhite'), id);
  }
});

test('one change across every photo is ONE Undo step, and Redo brings it back', () => {
  let h = startHistory(newShareDoc());
  h = commit(h, applyFinish(h.present, 'a', null, 'all-photos', white, ['a', 'b', 'c']));
  assert.equal(h.past.length, 1);
  h = undo(h);
  assert.equal(finishOf(photoShare(h.present, 'b'), 'frame').border.kind, 'none');
  h = redo(h);
  assert.equal(finishOf(photoShare(h.present, 'c'), 'frame').border.kind, 'warmWhite');
  assert.equal(commit(h, h.present), h, 'no change, no step');
});

test('shapes are added for this photo or all photos, never twice, and Your frame cannot be removed', () => {
  let doc = addShape(newShareDoc(), 'a', 'story', undefined, true, ['a', 'b']);
  assert.ok(photoShare(doc, 'b').shapes.some((s) => s.preset === 'story'));
  assert.ok(photoShare(doc, 'z').shapes.some((s) => s.preset === 'story'), 'the template too');
  doc = addShape(doc, 'a', 'story', undefined, false);
  assert.equal(photoShare(doc, 'a').shapes.filter((s) => s.preset === 'story').length, 1);
  doc = addShape(doc, 'a', 'custom', 2.5, false);
  doc = addShape(doc, 'a', 'custom', 0.5, false);
  assert.equal(photoShare(doc, 'a').shapes.filter((s) => s.preset === 'custom').length, 2);
  assert.equal(addShape(doc, 'a', 'custom', undefined, false), doc, 'a custom shape needs a ratio');
  assert.equal(removeShape(doc, 'a', 'frame'), doc);
  doc = removeShape(doc, 'a', 'story');
  assert.ok(!photoShare(doc, 'a').shapes.some((s) => s.preset === 'story'));
  assert.ok(!photoShare(doc, 'a').selected.includes('story'));
});

test('reframing is kept per shape and reset by null', () => {
  let doc = setOverride(with45(), 'a', 'ig45', { cx: 0.3, cy: 2, zoom: 20 });
  assert.deepEqual(photoShare(doc, 'a').overrides.ig45, { cx: 0.3, cy: 1, zoom: 8 });
  doc = setOverride(doc, 'a', 'ig45', null);
  assert.equal(photoShare(doc, 'a').overrides.ig45, undefined);
});

test('files: each ticked shape in its shown version, plus the overlay copy when asked (on by default)', () => {
  // Nothing is written on a photo until the person turns the text on (owner, 30 Nov 2026).
  assert.equal(hasOverlay(DEFAULT_FINISH), false, 'text is off at the start');
  assert.equal(shareOutputs(with45(), ['a', 'b'], true).length, 2 * 2, 'no overlay copies while nothing is drawn');
  const doc = applyFinish(with45(), 'a', null, 'all-photos', (f) => ({ ...f, overlay: { ...f.overlay, on: true } }), ['a', 'b']);
  assert.ok(hasOverlay(finishOf(photoShare(doc, 'a'), 'ig45')), 'the starting rows draw something once on');
  const both = shareOutputs(doc, ['a', 'b'], true);
  assert.equal(both.length, 2 * 2 * 2);
  assert.deepEqual(shareOutputs(doc, ['a'], false).map((o) => [o.shape.id, o.overlay]), [['frame', true], ['ig45', true]]);
  assert.deepEqual(both.slice(0, 2).map((o) => [o.shape.id, o.overlay]), [['frame', true], ['frame', false]]);
  const clean = setVersion(doc, 'a', 'frame', 'clean');
  assert.deepEqual(shareOutputs(clean, ['a'], false).map((o) => [o.shape.id, o.overlay]), [['frame', false], ['ig45', true]]);
  // Nothing to draw: no overlay copy, even when asked.
  const bare = applyFinish(doc, 'a', null, 'all-shapes', (f) => ({ ...f, overlay: { ...f.overlay, rows: [] } }));
  assert.equal(shareOutputs(bare, ['a'], true).length, 2);
  const none = setSelected(setSelected(doc, 'a', 'frame', false), 'a', 'ig45', false);
  assert.equal(shareOutputs(none, ['a'], true).length, 0);
});

test('new text and a new mark reveal only edited formats, preserving existing clean choices on load and other edits', () => {
  const textOn = (f: ShareFinish): ShareFinish => ({ ...f, overlay: { ...f.overlay, on: true } });
  const markOn = (f: ShareFinish): ShareFinish => ({ ...f, watermark: { ...f.watermark, kind: 'kite' } });
  const base = setSelected(with45(), 'a', 'ig45', false);
  const text = applyFinish(base, 'a', 'frame', 'selected', textOn, [], ['ig45']);
  assert.deepEqual(photoShare(text, 'a').version, { ig45: 'overlay' }, 'a frame need not be ticked to edit it');
  assert.deepEqual(photoShare(text, 'b').version, {});
  assert.deepEqual(shareOutputs(text, ['a'], false).map((o) => [o.shape.id, o.overlay]), [['frame', false]]);

  const clean = setVersion(text, 'a', 'ig45', 'clean');
  const reopened = cleanPhotoShare(JSON.parse(JSON.stringify(photoShare(clean, 'a'))))!;
  assert.equal(reopened.version.ig45, 'clean');
  const afterBorder = applyFinish(clean, 'a', 'ig45', 'selected', white);
  assert.equal(photoShare(afterBorder, 'a').version.ig45, 'clean');
  const mark = applyFinish(afterBorder, 'a', 'ig45', 'selected', markOn);
  assert.equal(photoShare(mark, 'a').version.ig45, 'overlay', 'a newly added mark is visible even when old text existed');
  assert.deepEqual(photoShare(mark, 'a').selected, ['frame']);
  assert.equal(undo(commit(startHistory(afterBorder), mark)).present, afterBorder);
});

test('duplicating one format preserves its recipe under an independent stored ID', () => {
  let doc = with45();
  doc = setOverride(doc, 'a', 'ig45', { cx: 0.6, cy: 0.4, zoom: 2 });
  doc = applyFinish(doc, 'a', null, 'selected', white);
  doc = setVersion(doc, 'a', 'ig45', 'overlay');
  const copy = duplicateShape(doc, 'a', 'ig45');
  assert.ok(copy);
  assert.equal(copy.shapeId, 'ig45-2');
  const kept = cleanPhotoShare(JSON.parse(JSON.stringify(photoShare(copy.doc, 'a'))))!;
  assert.deepEqual(kept.shapes.map(({ id }) => id), ['frame', 'ig45', 'ig45-2']);
  assert.deepEqual(kept.overrides['ig45-2'], kept.overrides.ig45);
  assert.deepEqual(kept.finish['ig45-2'], kept.finish.ig45);
  assert.equal(kept.version['ig45-2'], 'overlay');
  assert.deepEqual(kept.selected, ['frame', 'ig45', 'ig45-2']);
  assert.deepEqual(photoShare(copy.doc, 'b'), photoShare(doc, 'b'));
  const moved = setOverride(copy.doc, 'a', 'ig45-2', { cx: 0.4, cy: 0.5, zoom: 3 });
  assert.equal(photoShare(moved, 'a').overrides.ig45.zoom, 2);
  assert.equal(photoShare(moved, 'a').overrides['ig45-2'].zoom, 3);
  assert.equal(undo(commit(startHistory(doc), copy.doc)).present, doc);
  assert.equal(duplicateShape(doc, 'a', 'not-there'), null);
  const unchecked = duplicateShape(setSelected(doc, 'a', 'ig45', false), 'a', 'ig45')!;
  assert.ok(!photoShare(unchecked.doc, 'a').selected.includes(unchecked.shapeId));
});
