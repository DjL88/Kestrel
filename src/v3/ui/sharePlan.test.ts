import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addShape, applyFinish, duplicateShape, newShareDoc, photoShare, setOverride, type ShareFinish } from '../../core/shareDoc';
import { shareFileName, YOUR_FRAME } from '../../core/shareShapes';
import type { V3Photo } from '../contract';
import { basePixelRect, canvasRows, isEngineFile, layoutPhoto, layoutShape, photoBase, photoFacts, photoOutputs, sourceCut, WHOLE } from './sharePlan';

const photo = (over: Partial<V3Photo['edit']> = {}): Pick<V3Photo, 'edit'> => ({
  edit: {
    status: 'ready', progress: 1, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: true,
    pixels: { width: 6000, height: 4000 }, message: null, ...over,
  },
});
/** Share starts with Your frame only; these checks add Instagram 4:5 on every photo, as "+ Add a shape" does. */
const with45 = () => addShape(newShareDoc(), 'a', 'ig45', undefined, true, ['a', 'b']);
const white = (f: ShareFinish): ShareFinish => ({ ...f, border: { kind: 'warmWhite', width: 5 } });

test('the base frame is the whole developed picture until Edit frames it', () => {
  const base = photoBase(photo());
  assert.deepEqual(base.rect, WHOLE);
  assert.equal(base.width, 6000);
  assert.equal(base.height, 4000);
  assert.equal(base.turned, false);
  assert.deepEqual(basePixelRect(base), { x: 0, y: 0, width: 6000, height: 4000 });
});

test('a low-confidence subject is not trusted: shapes keep the middle and say so', () => {
  const low = photoBase(photo({ auto: { subject: { box: { x: 0.7, y: 0.4, w: 0.1, h: 0.1 }, confidence: 'low' } } as never }));
  assert.equal(low.subject, null);
  const share = photoShare(with45(), 'a');
  const ig = layoutPhoto(share, low).find((l) => l.shape.id === 'ig45')!;
  assert.equal(ig.plan.fit, 'unsure');
});

test('every shape is full size for its shape and never larger than the picture', () => {
  const base = photoBase(photo({ auto: { subject: { box: { x: 0.6, y: 0.3, w: 0.15, h: 0.3 }, confidence: 'high' } } as never }));
  for (const layout of layoutPhoto(photoShare(with45(), 'a'), base)) {
    assert.ok(layout.output.width <= 6000 && layout.output.height <= 4000);
    assert.deepEqual(layout.photoBox, { x: 0, y: 0, ...layout.output });
  }
  const ig = layoutPhoto(photoShare(with45(), 'a'), base).find((l) => l.shape.id === 'ig45')!;
  assert.equal(ig.output.height, 4000);
  assert.equal(ig.output.width, 3200);
});

test('a border shrinks the photo inside the shape and keeps the shape', () => {
  const base = photoBase(photo());
  const doc = applyFinish(with45(), 'a', 'ig45', 'all-shapes', white);
  const share = photoShare(doc, 'a');
  const layout = layoutShape(share.shapes[1], base, null, share.finish.ig45)!;
  assert.ok(layout.border);
  assert.equal(layout.output.width / layout.output.height, 0.8);
  assert.ok(layout.photoBox.width < layout.output.width && layout.photoBox.height < layout.output.height);
  assert.ok(layout.photoBox.x > 0 && layout.photoBox.y > 0);
});

test('only an untouched clean Your frame goes to the engine job; anything finished or moved is drawn', () => {
  let doc = newShareDoc();
  assert.equal(isEngineFile(YOUR_FRAME, photoShare(doc, 'a'), false), true);
  assert.equal(isEngineFile(YOUR_FRAME, photoShare(doc, 'a'), true), false);
  assert.equal(isEngineFile({ id: 'ig45', preset: 'ig45' }, photoShare(doc, 'a'), false), false);
  doc = setOverride(doc, 'a', 'frame', { cx: 0.5, cy: 0.5, zoom: 2 });
  assert.equal(isEngineFile(YOUR_FRAME, photoShare(doc, 'a'), false), false);
  doc = applyFinish(newShareDoc(), 'a', 'frame', 'all-shapes', white);
  assert.equal(isEngineFile(YOUR_FRAME, photoShare(doc, 'a'), false), false);
});

test('the preview and the full-size source cut the same part of the picture', () => {
  const base = { rect: { x0: 0.1, y0: 0, x1: 0.9, y1: 1 } };
  const frac = { x0: 0.25, y0: 0.1, x1: 0.75, y1: 0.9 };
  // Preview: the whole picture at 1200 × 800.
  const a = sourceCut(1200, 800, WHOLE, base.rect, frac);
  // Full size: only the base frame, 4800 × 4000 of a 6000 × 4000 picture.
  const b = sourceCut(4800, 4000, base.rect, base.rect, frac);
  assert.ok(Math.abs(a.x / 1200 - (0.1 + 0.8 * 0.25)) < 1e-9);
  assert.ok(Math.abs((b.x / 4800) * 0.8 + 0.1 - a.x / 1200) < 1e-9);
  assert.ok(Math.abs(b.width / 4800 - 0.5) < 1e-9);
});

test('overlay facts come from the photo only; nothing is invented', () => {
  const facts = photoFacts({ name: 'DSC_1.NEF', rating: 0, exif: { make: 'NIKON CORPORATION', model: 'NIKON Z 8', iso: 3200 } });
  assert.deepEqual(facts, { filename: 'DSC_1.NEF', make: 'NIKON CORPORATION', model: 'NIKON Z 8', iso: 3200 });
  assert.equal('title' in facts, false);
  assert.equal('place' in facts, false);
});

test('the canvas keeps each shape at its true aspect and wraps rows', () => {
  const spots = canvasRows([1.5, 0.8, 1, 9 / 16, 16 / 9], 700, 200);
  assert.ok(Math.abs(spots[0].w / spots[0].h - 1.5) < 0.01);
  assert.ok(Math.abs(spots[1].w / spots[1].h - 0.8) < 0.01);
  assert.ok(spots.some((s) => s.y > 0), 'wraps to a second row');
});

test('a "With overlay" copy that would draw nothing on a photo is not saved twice', () => {
  const bare = { id: 'a', name: 'A.jpg', rating: 0, exif: {} };
  const known = { id: 'b', name: 'B.NEF', rating: 0, exif: { make: 'Nikon', model: 'Z 8' } };
  const doc = applyFinish(with45(), 'a', null, 'all-photos', (f) => ({ ...f, overlay: { ...f.overlay, on: true } }), ['a', 'b']);
  // Your frame and 4:5 on each; the default rows need a title, camera or exposure the bare photo does not record.
  assert.equal(photoOutputs(doc, [bare], true).length, 2);
  assert.equal(photoOutputs(doc, [known], true).length, 4);
  assert.equal(photoOutputs(doc, [known], false).length, 2);
  const kite = applyFinish(doc, 'a', 'frame', 'all-shapes', (f) => ({ ...f, watermark: { ...f.watermark, kind: 'kite' } }));
  assert.equal(photoOutputs(kite, [bare], true).length, 4);
});

test('a copy of Your frame has its own JPEG filename and is never counted as the one engine file', () => {
  const copy = duplicateShape(newShareDoc(), 'a', 'frame')!;
  const share = photoShare(copy.doc, 'a');
  const copiedFrame = share.shapes.find((shape) => shape.id === copy.shapeId)!;
  assert.equal(isEngineFile(YOUR_FRAME, share, false), true);
  assert.equal(isEngineFile(copiedFrame, share, false), false);
  assert.equal(shareFileName('bird.NEF', copiedFrame, 3 / 2, false, 'jpg', new Set()), 'bird-inflight-frame-2.jpg');
});
