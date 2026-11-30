import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collagePage, createCollage, placeCollagePhoto } from '../../core/collage';
import { blurredPhotoBackground } from '../../core/collageBackground';
import { addFrame, applyTemplate, backgroundPatch, makeCustom, moveFrame, pdfCheck, removeFrame, resizeFrame } from './collageEdit';

const start = () => {
  const doc = createCollage(['a', 'b', 'c'], 'portrait');
  return { ...doc, pages: [doc.pages[0]], activePageId: doc.pages[0].id };
};

test('✎ Custom layout keeps the page, its photos and their framing', () => {
  const doc = start();
  const before = collagePage(doc);
  const { doc: custom } = makeCustom(doc, 0.8);
  const page = collagePage(custom);
  assert.equal(page.customLayout, true);
  assert.deepEqual(page.slots.map((s) => s.photoId), before.slots.map((s) => s.photoId));
  assert.equal(custom.pages.length, 1);
});

test('frames move with snapping, resize, and can be added and removed', () => {
  const { doc } = makeCustom(start(), 0.8);
  const first = collagePage(doc).slots[0];
  // Close to the page's left edge: snaps onto it and says so.
  const moved = moveFrame(doc, 0.8, first.id, 0.8, first.y);
  assert.equal(collagePage(moved.doc).slots[0].x, 0);
  assert.ok(moved.guides.some((g) => g.axis === 'x'));
  const sized = resizeFrame(moved.doc, 0.8, first.id, 'se', { x: 60, y: 60 });
  const s = collagePage(sized.doc).slots[0];
  assert.ok(s.x + s.width <= 60.0001 && s.y + s.height <= 60.0001);
  const more = addFrame(sized.doc, 0.8);
  assert.equal(collagePage(more).slots.length, 4);
  const added = collagePage(more).slots[3];
  assert.equal(added.photoId, null);
  assert.equal(collagePage(removeFrame(more, 0.8, added.id)).slots.length, 3);
});

test('Four seasons fills by capture date only; undated picks are left, never guessed into a season', () => {
  const day = (m: number) => Date.UTC(2025, m - 1, 15);
  const picks = [{ id: 'spring', takenAt: day(4) }, { id: 'summer', takenAt: day(7) }, { id: 'nodate', takenAt: null }, { id: 'winter', takenAt: day(1) }];
  const got = applyTemplate(start(), 'four-seasons', picks, []);
  const page = collagePage(got.doc);
  assert.deepEqual(page.slots.map((s) => s.photoId), ['spring', 'summer', null, 'winter']);
  assert.equal(got.missingSeasons, 1);
  assert.equal(got.undated, 1);
  assert.equal(page.customLayout, true);
});

test('Before and after and Staggered four take the best picks in order, with the template\'s own style', () => {
  const ba = collagePage(applyTemplate(start(), 'before-after', [], ['x', 'y', 'z']).doc);
  assert.deepEqual(ba.slots.map((s) => s.photoId), ['x', 'y']);
  assert.equal(ba.background, '#202020');
  const stag = collagePage(applyTemplate(start(), 'staggered-four', [], ['a', 'b']).doc);
  assert.deepEqual(stag.slots.map((s) => s.photoId), ['a', 'b', null, null]);
});

test('a blurred photo background keeps a known colour under it', () => {
  assert.deepEqual(backgroundPatch(blurredPhotoBackground('a', { fallbackColour: '#101010' })), { background: '#101010', backgroundPhotoId: 'a' });
  assert.deepEqual(backgroundPatch({ kind: 'colour', colour: '#ffffff' }), { background: '#ffffff', backgroundPhotoId: null });
});

test('the PDF check counts frames that would be enlarged at 300 ppi, and unknown sizes as unknown', () => {
  let doc = start();
  const page = collagePage(doc);
  doc = placeCollagePhoto(doc, page.slots[0].id, 'big');
  const sizes: Record<string, { width: number; height: number }> = { big: { width: 8000, height: 8000 }, b: { width: 300, height: 200 } };
  const a4 = pdfCheck(collagePage(doc), 'a4', (id) => sizes[id] ?? null);
  assert.equal(a4.low, 1, 'the 300 × 200 photo is too small for its frame');
  assert.equal(a4.unknown, 1, 'photo c has no known size');
  assert.equal(a4.filled, 3);
});
