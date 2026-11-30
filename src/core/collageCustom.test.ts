import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCollage, readCollage, collagePage, type CollageDocument } from './collage';
import {
  addCustomFrame, applyCustomLayoutToPage, customLayoutFromPage, customLayoutFromTemplate, deserialiseCustomLayout,
  emptyCustomLayout, emptyMyLayouts, moveCustomFrame, readMyLayouts, removeCustomFrame, resizeCustomFrame,
  saveAsMyLayout, serialiseCustomLayout, useMyLayout, assignCustomFramePhoto,
} from './collageCustom';
import { backgroundFromPhotos, backgroundRenderSteps, blurredPhotoBackground, pickBackgroundColour, readCollageBackground } from './collageBackground';

const twoFrames = () => {
  let l = emptyCustomLayout(1, 4);
  l = addCustomFrame(l, { x: 10, y: 10, w: 30, h: 30 }, 'a');
  l = addCustomFrame(l, { x: 60, y: 60, w: 20, h: 20 });
  return l;
};

test('moving a frame snaps to the page margin and reports the guide', () => {
  const l = twoFrames();
  const id = l.frames[0].id;
  const { layout, guides } = moveCustomFrame(l, id, 5, 30.7);
  assert.equal(layout.frames[0].x, 4);
  assert.ok(guides.some((g) => g.axis === 'x' && g.kind === 'margin' && g.at === 4));
  assert.equal(layout.frames[0].w, 30, 'a move never resizes');
});

test('moving snaps a centre to the page centre and an edge to another frame', () => {
  const l = twoFrames();
  const id = l.frames[0].id;
  // Centre at 50.8 → 50 (page centre). Bottom edge at 59.2 → 60 (other frame top).
  const { layout, guides } = moveCustomFrame(l, id, 35.8, 29.2);
  assert.equal(layout.frames[0].x, 35);
  assert.equal(layout.frames[0].y, 30);
  assert.ok(guides.some((g) => g.axis === 'x' && g.kind === 'page-centre'));
  assert.ok(guides.some((g) => g.axis === 'y' && g.kind === 'frame-edge' && g.frameId === l.frames[1].id && g.at === 60));
});

test('frames stay inside the page; snapping can be turned off', () => {
  const l = twoFrames();
  const id = l.frames[0].id;
  const out = moveCustomFrame(l, id, 95, -20).layout.frames[0];
  assert.deepEqual([out.x, out.y], [70, 0]);
  const free = moveCustomFrame(l, id, 5, 31, { threshold: 0 });
  assert.deepEqual([free.layout.frames[0].x, free.layout.frames[0].y], [5, 31]);
  assert.deepEqual(free.guides, []);
});

test('resizing moves only the dragged edges, snaps them and keeps the minimum size', () => {
  const l = twoFrames();
  const id = l.frames[0].id;
  const e = resizeCustomFrame(l, id, 'se', { x: 59.4, y: 95.5 });
  assert.deepEqual([e.layout.frames[0].x, e.layout.frames[0].y, e.layout.frames[0].w, e.layout.frames[0].h], [10, 10, 50, 86]);
  assert.ok(e.guides.some((g) => g.axis === 'y' && g.kind === 'margin' && g.at === 96));
  const w = resizeCustomFrame(l, id, 'w', { x: 200 });
  assert.equal(w.layout.frames[0].w, 5);
  assert.equal(w.layout.frames[0].x + w.layout.frames[0].w, 40, 'the right edge stays put');
  const n = resizeCustomFrame(l, id, 'n', { y: -50 }, { threshold: 0 });
  assert.deepEqual([n.layout.frames[0].y, n.layout.frames[0].h], [0, 40]);
});

test('frames with photos are never removed; empty ones can be', () => {
  const l = twoFrames();
  assert.equal(removeCustomFrame(l, l.frames[0].id).frames.length, 2);
  assert.equal(removeCustomFrame(l, l.frames[1].id).frames.length, 1);
  assert.equal(assignCustomFramePhoto(l, l.frames[1].id, 'b').frames[1].photoId, 'b');
});

test('any built-in layout converts to a custom one, with tilt and cut shapes reported, not hidden', () => {
  const grid = customLayoutFromTemplate('grid', 1, ['a', 'b']);
  assert.equal(grid.layout.frames.length, 4);
  assert.deepEqual(grid.layout.frames.map((f) => f.photoId), ['a', 'b', null, null]);
  assert.deepEqual(grid.notes, []);
  assert.ok(customLayoutFromTemplate('scattered').notes.includes('collage.custom.rotationReset'));
  assert.ok(customLayoutFromTemplate('diagonal').notes.includes('collage.custom.clipShapeDropped'));
  for (const f of customLayoutFromTemplate('scattered').layout.frames) assert.ok(f.x >= 0 && f.y >= 0 && f.x + f.w <= 100 && f.y + f.h <= 100);
});

test('a collage page round-trips through a custom layout and the existing reader accepts it', () => {
  const doc = createCollage(['a', 'b', 'c', 'd']);
  const { layout } = customLayoutFromPage(collagePage(doc));
  const moved = moveCustomFrame(layout, layout.frames[0].id, 20, 20, { threshold: 0 }).layout;
  const page = applyCustomLayoutToPage(collagePage(doc), moved);
  const next: CollageDocument = { ...doc, pages: [page] };
  const read = readCollage(JSON.parse(JSON.stringify(next)));
  assert.ok(read);
  assert.equal(read.pages[0].customLayout, true);
  assert.equal(read.pages[0].slots[0].x, 20);
  assert.deepEqual(read.pages[0].slots.map((s) => s.photoId), ['a', 'b', 'c', 'd']);
});

test('serialise and deserialise; malformed layouts are refused whole', () => {
  const l = twoFrames();
  assert.deepEqual(deserialiseCustomLayout(serialiseCustomLayout(l)), l);
  assert.equal(deserialiseCustomLayout('{'), null);
  const bad = JSON.parse(serialiseCustomLayout(l));
  bad.frames[0].x = 90;
  assert.equal(deserialiseCustomLayout(JSON.stringify(bad)), null);
  const tilted = JSON.parse(serialiseCustomLayout(l));
  tilted.frames[0].rotation = 5;
  assert.equal(deserialiseCustomLayout(JSON.stringify(tilted)), null);
});

test('save as my layout stores shapes only, replaces by name, refuses empty names', () => {
  const l = twoFrames();
  const first = saveAsMyLayout(emptyMyLayouts(), l, '  Gallery wall  ', new Date('2026-11-30T10:00:00Z'));
  assert.ok(first.ok);
  assert.equal(first.saved.name, 'Gallery wall');
  assert.ok(first.saved.layout.frames.every((f) => f.photoId === null));
  const again = saveAsMyLayout(first.library, l, 'gallery WALL');
  assert.ok(again.ok);
  assert.equal(again.library.layouts.length, 1);
  const none = saveAsMyLayout(first.library, l, '   ');
  assert.equal(none.ok, false);
  if (!none.ok) assert.equal(none.error, 'collage.myLayouts.nameRequired');
  const reread = readMyLayouts(JSON.parse(JSON.stringify(first.library)));
  assert.deepEqual(reread, first.library);
  const used = useMyLayout(first.saved, ['x', 'y', 'z']);
  assert.deepEqual(used.layout.frames.map((f) => f.photoId), ['x', 'y']);
  assert.deepEqual(used.unplaced, ['z']);
  assert.notEqual(used.layout.frames[0].id, first.saved.layout.frames[0].id);
});

const solid = (r: number, g: number, b: number, n = 4) => ({ width: n, height: 1, data: Uint8ClampedArray.from(Array.from({ length: n }, () => [r, g, b, 255]).flat()) });

test('background colour from photos: dominant and linear-light average; no pixels means unknown', () => {
  const mostlyRed = { width: 4, height: 1, data: Uint8ClampedArray.from([200, 0, 0, 255, 200, 0, 0, 255, 200, 0, 0, 255, 0, 0, 200, 255]) };
  assert.equal(pickBackgroundColour([mostlyRed], 'dominant'), '#c80000');
  // Black and white average in linear light is mid-grey #bcbcbc, not #808080.
  assert.equal(pickBackgroundColour([solid(0, 0, 0), solid(255, 255, 255)], 'average'), '#bcbcbc');
  // Each photo counts equally regardless of size.
  assert.equal(pickBackgroundColour([solid(255, 0, 0, 100), solid(0, 0, 255, 1), solid(0, 0, 255, 1)], 'dominant'), '#0000ff');
  assert.equal(pickBackgroundColour([], 'average'), null);
  assert.equal(backgroundFromPhotos(['a'], [], 'average'), null);
  assert.deepEqual(backgroundFromPhotos(['a'], [solid(10, 20, 30)], 'average'), { kind: 'from-photos', photoIds: ['a'], method: 'average', colour: '#0a141e' });
});

test('blurred photo background is a render recipe with a fallback fill', () => {
  const bg = blurredPhotoBackground('p1', { blur: 5, dim: 0.2 });
  assert.deepEqual(backgroundRenderSteps(bg, { width: 2000, height: 1000 }), [
    { op: 'fill', colour: '#ffffff' }, { op: 'draw-photo-cover', photoId: 'p1' },
    { op: 'blur', radiusPx: 100, edge: 'clamp' }, { op: 'fill-alpha', colour: '#000000', alpha: 0.2 },
  ]);
  assert.deepEqual(backgroundRenderSteps({ kind: 'colour', colour: '#123456' }, { width: 1, height: 1 }), [{ op: 'fill', colour: '#123456' }]);
  assert.deepEqual(readCollageBackground(JSON.parse(JSON.stringify(bg))), bg);
  assert.equal(readCollageBackground({ kind: 'blurred-photo', photoId: 'p', blur: 99, dim: 0, fallbackColour: '#ffffff' }), null);
});
