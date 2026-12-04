import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changeVideo, containBox, cropInImage, DEFAULT_VIDEO, engineStyle, moveBox, NOTICE_WORDS, picturesFor, planBoxes, planFor,
  rawSideOf, reasonWord, resizeBox, snapBox, subjectPx, toPx, videoFileName,
} from './videoPlan';
import { shareVideo } from '../../i18n/areas/v3/shareVideo';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('a new style or shape drops the boxes; length stays whole seconds from 6 to 15', () => {
  const boxed = { ...DEFAULT_VIDEO, start: { x: 0, y: 0, w: 0.5, h: 0.5 }, end: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } };
  assert.equal(changeVideo(boxed, { shape: '1:1' }).start, null);
  assert.equal(changeVideo(boxed, { style: 'zoomOut' }).end, null);
  assert.notEqual(changeVideo(boxed, { easing: 'lively' }).start, null);
  assert.equal(changeVideo(DEFAULT_VIDEO, { seconds: 3 }).seconds, 6);
  assert.equal(changeVideo(DEFAULT_VIDEO, { seconds: 99 }).seconds, 15);
  assert.equal(changeVideo(DEFAULT_VIDEO, { seconds: 9.6 }).seconds, 10);
});

test('styles map to the engine and to the pictures they need', () => {
  assert.equal(engineStyle({ style: 'beforeAfter', blend: 'wipe' }), 'beforeAfterWipe');
  assert.equal(engineStyle({ style: 'beforeAfter', blend: 'crossfade' }), 'beforeAfterCrossfade');
  assert.equal(engineStyle({ style: 'rawVsEdit', blend: 'wipe' }), 'rawVsEdit');
  assert.deepEqual(['zoomIn', 'beforeAfter', 'rawVsEdit', 'picksSlideshow'].map((s) => picturesFor(s as never)), ['one', 'two', 'two', 'picks']);
});

test('RAW vs Edit is only called a RAW decode when the pictures came from the sensor', () => {
  assert.equal(rawSideOf({ kind: 'raw', edit: { fromSensor: true } }), 'rawDecode');
  assert.equal(rawSideOf({ kind: 'raw', edit: { fromSensor: false } }), 'embeddedPreview');
  assert.equal(rawSideOf({ kind: 'jpeg', edit: { fromSensor: false } }), 'unknown');
  const before = { width: 3000, height: 2000 };
  const plan = planFor({ ...DEFAULT_VIDEO, style: 'rawVsEdit' }, [before, before], { reducedMotion: false, overlayRows: 0, rawSide: 'unknown' });
  assert.ok(plan.ok);
  assert.equal(plan.ok && plan.labels?.a, 'video.label.originalUnknown');
});

test('the planned boxes are the first and last crops; a moved start box is used and kept inside the picture', () => {
  const size = { width: 6000, height: 4000, subject: { x: 3600, y: 1500, width: 600, height: 600 } };
  const plan = planFor(DEFAULT_VIDEO, [size], { reducedMotion: false, overlayRows: 0 });
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const boxes = planBoxes(plan)!;
  assert.ok(boxes.end.w < boxes.start.w, 'zoom in ends tighter than it starts');
  // The shape stays 9:16 in pixels.
  near((boxes.start.w * 6000) / (boxes.start.h * 4000), 9 / 16, 0.01);
  const moved = moveBox(boxes.start, -1, 0);
  near(moved.x, 0);
  // Without a subject the moved box is used as it is.
  const again = planFor({ ...DEFAULT_VIDEO, start: moved }, [{ width: 6000, height: 4000 }], { reducedMotion: false, overlayRows: 0 });
  assert.ok(again.ok);
  if (again.ok) near(planBoxes(again)!.start.x, 0, 1e-3);
  // With one, the engine moves it just enough to keep the subject wholly in frame.
  const kept = planFor({ ...DEFAULT_VIDEO, start: moved }, [size], { reducedMotion: false, overlayRows: 0 });
  assert.ok(kept.ok);
  if (kept.ok) {
    const s = planBoxes(kept)!.start;
    assert.ok(s.x * 6000 <= 3600 && (s.x + s.w) * 6000 >= 4200 - 1e-6, 'subject inside the start crop');
  }
});

test('reduced motion: still crops, no zoom', () => {
  const plan = planFor(DEFAULT_VIDEO, [{ width: 6000, height: 4000 }], { reducedMotion: true, overlayRows: 0 });
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const boxes = planBoxes(plan)!;
  near(boxes.start.w, boxes.end.w);
  assert.ok(plan.notices.includes('video.notice.reducedMotionCrossfade'));
});

test('overlay rows at the end only when switched on and there are rows', () => {
  const size = { width: 6000, height: 4000 };
  const on = planFor(DEFAULT_VIDEO, [size], { reducedMotion: false, overlayRows: 2 });
  const off = planFor({ ...DEFAULT_VIDEO, overlayEnd: false }, [size], { reducedMotion: false, overlayRows: 2 });
  assert.ok(on.ok && off.ok);
  if (!on.ok || !off.ok) return;
  assert.ok(on.frames.some((f) => f.overlayOpacity > 0));
  assert.ok(off.frames.every((f) => f.overlayOpacity === 0));
});

test('boxes resize round their centre, keep their aspect and never leave the picture', () => {
  const box = { x: 0.4, y: 0.4, w: 0.2, h: 0.1 };
  const big = resizeBox(box, 1.5);
  near(big.w / big.h, 2);
  near(big.x + big.w / 2, 0.5);
  const huge = resizeBox(box, 100);
  near(huge.w / huge.h, 2);
  assert.ok(huge.w <= 1 && huge.h <= 1 && huge.x >= 0 && huge.y >= 0 && huge.x + huge.w <= 1 + 1e-9);
  const tiny = resizeBox(box, 0.01);
  assert.ok(tiny.w >= 0.05 && tiny.h >= 0.05 - 1e-9);
  assert.deepEqual(containBox({ x: 0.9, y: -1, w: 0.5, h: 0.5 }), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
});

test('a crop on the base frame lands on the same place in the whole preview', () => {
  const crop = { x: 0, y: 0, width: 1000, height: 500 };
  const r = cropInImage(crop, { width: 2000, height: 1000 }, { x0: 0.5, y0: 0.5, x1: 1, y1: 1 }, { width: 400, height: 200 });
  assert.deepEqual(r, { x: 200, y: 100, width: 100, height: 50 });
  assert.deepEqual(toPx({ x: 0.5, y: 0.25, w: 0.1, h: 0.1 }, { width: 100, height: 200 }), { x: 50, y: 50, width: 10, height: 20 });
  assert.equal(subjectPx(null, { width: 1, height: 1 }), undefined);
});

test('every engine key has words, and an unknown reason is never shown as code', () => {
  for (const word of Object.values(NOTICE_WORDS)) assert.equal(typeof shareVideo[word], 'string');
  assert.equal(reasonWord('video.unsupported.noVideoEncoder'), 'videoNoEncoder');
  assert.equal(reasonWord('something.new'), 'videoErrFailed');
});

test('file names say the style and shape and never clash', () => {
  const used = new Set<string>();
  assert.equal(videoFileName('DSC_1.NEF', { style: 'zoomIn', shape: '9:16' }, used), 'DSC_1-inflight-video-zoomIn-9x16.mp4');
  assert.equal(videoFileName('DSC_1.NEF', { style: 'zoomIn', shape: '9:16' }, used), 'DSC_1-inflight-video-zoomIn-9x16-2.mp4');
});

test('snapBox draws a dragged box to the frame edge, centre and thirds, and Alt leaves it free', () => {
  const near = snapBox({ x: 0.012, y: 0.4, w: 0.3, h: 0.3 });
  assert.equal(near.box.x, 0);
  assert.equal(near.x, 0);
  const centre = snapBox({ x: 0.355, y: 0.1, w: 0.3, h: 0.3 });
  assert.ok(Math.abs(centre.box.x + centre.box.w / 2 - 0.5) < 1e-9);
  assert.equal(centre.x, 0.5);
  const far = snapBox({ x: 0.2, y: 0.2, w: 0.1, h: 0.1 });
  assert.deepEqual([far.x, far.y], [null, null]);
  const free = snapBox({ x: 0.012, y: 0.4, w: 0.3, h: 0.3 }, true);
  assert.equal(free.box.x, 0.012);
});
