import assert from 'node:assert/strict';
import test from 'node:test';
import { contains, ease, largestCrop, outputSizeFor, planVideo, VIDEO_FPS, type Rect, type VideoPlan, type VideoPlanInput } from './videoMotion';

const photo = { width: 6000, height: 4000 };
const subject: Rect = { x: 3000, y: 1500, width: 600, height: 500 };
const base: VideoPlanInput = { style: 'zoomIn', shape: '9:16', durationSeconds: 8, easing: 'calm', sources: [{ ...photo, subject }] };

function ok(input: VideoPlanInput): VideoPlan {
  const r = planVideo(input);
  assert.equal(r.ok, true, `expected a plan, got ${JSON.stringify(r)}`);
  return r as VideoPlan;
}

const inside = (r: Rect, size: { width: number; height: number }) => r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.width <= size.width + 1e-6 && r.y + r.height <= size.height + 1e-6;

test('output sizes match the shapes and are even', () => {
  assert.deepEqual(outputSizeFor('9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(outputSizeFor('4:5'), { width: 1080, height: 1350 });
  assert.deepEqual(outputSizeFor('1:1'), { width: 1080, height: 1080 });
});

test('16:9 is landscape at 1920 × 1080: crops keep the shape inside the photo, and a small photo lowers the size', () => {
  assert.deepEqual(outputSizeFor('16:9'), { width: 1920, height: 1080 });
  assert.deepEqual(outputSizeFor('16:9', 1280), { width: 1280, height: 720 });
  const plan = planVideo({ ...base, shape: '16:9' }) as VideoPlan;
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.output, { width: 1920, height: 1080 });
  for (const frame of plan.frames) {
    assert.ok(Math.abs(frame.a.crop.width / frame.a.crop.height - 16 / 9) < 1e-6);
    assert.ok(frame.a.crop.width >= 1920 - 1e-6, 'never enlarged');
    assert.ok(inside(frame.a.crop, photo));
  }
  const small = planVideo({ ...base, shape: '16:9', sources: [{ width: 1200, height: 900 }] }) as VideoPlan;
  assert.equal(small.output.width, 1200);
  assert.ok(small.notices.includes('video.notice.outputReducedToPhotoSize'));
});

test('easing runs 0 → 1, is monotonic and never overshoots', () => {
  for (const kind of ['calm', 'lively'] as const) {
    assert.equal(ease(kind, 0), 0);
    assert.equal(ease(kind, 1), 1);
    let prev = 0;
    for (let i = 0; i <= 100; i++) { const v = ease(kind, i / 100); assert.ok(v >= prev - 1e-12 && v <= 1); prev = v; }
  }
  // Lively is slower at the very start and quicker in the middle than Calm.
  assert.ok(ease('lively', 0.1) < ease('calm', 0.1));
});

test('durations outside 6–15 s and bad inputs are refused with a reason', () => {
  assert.deepEqual(planVideo({ ...base, durationSeconds: 5 }), { ok: false, reason: 'video.error.durationOutOfRange' });
  assert.deepEqual(planVideo({ ...base, durationSeconds: 16 }), { ok: false, reason: 'video.error.durationOutOfRange' });
  assert.deepEqual(planVideo({ ...base, sources: [] }), { ok: false, reason: 'video.error.noSource' });
  assert.deepEqual(planVideo({ ...base, style: 'beforeAfterWipe' }), { ok: false, reason: 'video.error.needsTwoPictures' });
  assert.deepEqual(planVideo({ ...base, style: 'rawVsEdit', sources: [photo, { width: 10, height: 10 }] }), { ok: false, reason: 'video.error.picturesDifferInSize' });
  assert.deepEqual(planVideo({ ...base, style: 'picksSlideshow' }), { ok: false, reason: 'video.error.needsTwoPicks' });
});

test('30 fps, one frame plan per frame, times rising', () => {
  const plan = ok(base);
  assert.equal(plan.fps, VIDEO_FPS);
  assert.equal(plan.frameCount, 240);
  assert.equal(plan.frames.length, 240);
  plan.frames.forEach((f, i) => { assert.equal(f.index, i); assert.ok(Math.abs(f.timeSeconds - i / 30) < 1e-9); });
});

test('Zoom to the subject: starts wide, ends tight, crops shrink steadily, subject always in frame, aspect kept', () => {
  const plan = ok(base);
  const aspect = plan.output.width / plan.output.height;
  const widths = plan.frames.map((f) => f.a.crop.width);
  assert.ok(widths[0] > widths[widths.length - 1] * 2);
  for (let i = 1; i < widths.length; i++) assert.ok(widths[i] <= widths[i - 1] + 1e-6);
  for (const f of plan.frames) {
    assert.equal(f.blend, 'none');
    assert.ok(contains(f.a.crop, subject), `subject left the frame at ${f.index}`);
    assert.ok(inside(f.a.crop, photo));
    assert.ok(f.a.crop.width >= plan.output.width - 1e-6, 'never enlarged');
    assert.ok(Math.abs(f.a.crop.width / f.a.crop.height - aspect) < 1e-9);
  }
});

test('Zoom out from the subject is the reverse path', () => {
  const zin = ok(base), zout = ok({ ...base, style: 'zoomOut' });
  assert.deepEqual(zout.frames[0].a.crop, zin.frames[zin.frameCount - 1].a.crop);
  assert.deepEqual(zout.frames[zout.frameCount - 1].a.crop, zin.frames[0].a.crop);
});

test('a small subject cannot be enlarged past the output size: the zoom stops and says so', () => {
  const tiny: Rect = { x: 2000, y: 2000, width: 40, height: 40 };
  const plan = ok({ ...base, sources: [{ ...photo, subject: tiny }] });
  const last = plan.frames[plan.frameCount - 1].a.crop;
  assert.ok(Math.abs(last.width - plan.output.width) < 1e-6);
  assert.ok(plan.notices.includes('video.notice.zoomLimitedByResolution'));
  for (const f of plan.frames) assert.ok(contains(f.a.crop, tiny));
});

test('a photo smaller than the output lowers the output, never enlarges, and says so', () => {
  const small = { width: 800, height: 600 };
  const plan = ok({ ...base, sources: [{ ...small, subject: { x: 300, y: 200, width: 100, height: 100 } }] });
  const max = largestCrop(small, 1080 / 1920);
  assert.ok(plan.output.width <= max.width);
  assert.equal(plan.output.width % 2, 0);
  assert.equal(plan.output.height % 2, 0);
  assert.ok(plan.notices.includes('video.notice.outputReducedToPhotoSize'));
  for (const f of plan.frames) assert.ok(f.a.crop.width >= plan.output.width - 1e-6);
});

test('a subject near the edge stays in frame and crops stay inside the photo', () => {
  const edge: Rect = { x: 5700, y: 3600, width: 300, height: 400 };
  for (const shape of ['9:16', '4:5', '1:1'] as const) {
    for (const style of ['zoomIn', 'zoomOut'] as const) {
      const plan = ok({ ...base, shape, style, easing: 'lively', sources: [{ ...photo, subject: edge }] });
      for (const f of plan.frames) { assert.ok(contains(f.a.crop, edge)); assert.ok(inside(f.a.crop, photo)); }
    }
  }
});

test('start and end overrides are corrected to keep the subject and the photo bounds', () => {
  const plan = ok({ ...base, start: { x: 0, y: 0, width: 500, height: 500 }, end: { x: 3000, y: 1500, width: 10, height: 10 } });
  for (const f of plan.frames) { assert.ok(contains(f.a.crop, subject)); assert.ok(inside(f.a.crop, photo)); assert.ok(f.a.crop.width >= plan.output.width - 1e-6); }
});

test('no subject: zooms on the centre and says so', () => {
  const plan = ok({ ...base, sources: [photo] });
  assert.ok(plan.notices.includes('video.notice.noSubjectUsingCentre'));
});

test('reduced motion: no zoom, two still crops joined by a crossfade', () => {
  const plan = ok({ ...base, reducedMotion: true });
  const a0 = plan.frames[0].a.crop, b0 = plan.frames[0].b!.crop;
  for (const f of plan.frames) {
    assert.equal(f.blend, 'crossfade');
    assert.deepEqual(f.a.crop, a0);
    assert.deepEqual(f.b!.crop, b0);
  }
  assert.equal(plan.frames[0].mix, 0);
  assert.equal(plan.frames[plan.frameCount - 1].mix, 1);
  assert.ok(plan.notices.includes('video.notice.reducedMotionCrossfade'));
});

test('Before → after wipe: holds before, wipes across, holds after; labels are keys', () => {
  const plan = ok({ ...base, style: 'beforeAfterWipe', sources: [{ ...photo, subject }, photo] });
  assert.equal(plan.frames[0].blend, 'wipe');
  assert.equal(plan.frames[0].mix, 0);
  assert.equal(plan.frames[plan.frameCount - 1].mix, 1);
  for (let i = 1; i < plan.frameCount; i++) assert.ok(plan.frames[i].mix >= plan.frames[i - 1].mix);
  for (const f of plan.frames) { assert.deepEqual(f.a.crop, f.b!.crop); assert.ok(contains(f.a.crop, subject)); }
  assert.deepEqual(plan.labels, { a: 'video.label.before', b: 'video.label.after' });
});

test('Before → after wipe with reduced motion becomes a crossfade', () => {
  const plan = ok({ ...base, style: 'beforeAfterWipe', reducedMotion: true, sources: [photo, photo] });
  assert.ok(plan.frames.every((f) => f.blend === 'crossfade'));
});

test('RAW vs Edit labels say honestly what the first picture is; unknown stays unknown', () => {
  const two = [photo, photo];
  assert.equal(ok({ ...base, style: 'rawVsEdit', sources: two, rawSide: 'rawDecode' }).labels?.a, 'video.label.rawDecode');
  assert.equal(ok({ ...base, style: 'rawVsEdit', sources: two, rawSide: 'embeddedPreview' }).labels?.a, 'video.label.cameraPreview');
  assert.equal(ok({ ...base, style: 'rawVsEdit', sources: two }).labels?.a, 'video.label.originalUnknown');
  assert.equal(ok({ ...base, style: 'rawVsEdit', sources: two }).labels?.b, 'video.label.edit');
});

test('Picks slideshow: every pick is shown, in order, with crossfades, subjects in frame', () => {
  const picks = [
    { width: 6000, height: 4000, subject: { x: 100, y: 100, width: 800, height: 900 } },
    { width: 4000, height: 6000, subject: { x: 1500, y: 2500, width: 1000, height: 1000 } },
    { width: 3000, height: 3000 },
  ];
  const plan = ok({ ...base, style: 'picksSlideshow', sources: picks, durationSeconds: 9 });
  const seen = new Set(plan.frames.map((f) => f.a.source));
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
  let last = 0;
  for (const f of plan.frames) {
    assert.ok(f.a.source >= last); last = f.a.source;
    for (const layer of [f.a, f.b].filter(Boolean) as { source: number; crop: Rect }[]) {
      const p = picks[layer.source];
      assert.ok(inside(layer.crop, p));
      if (p.subject) assert.ok(contains(layer.crop, p.subject));
    }
  }
  assert.ok(plan.frames.some((f) => f.blend === 'crossfade'));
});

test('Picks slideshow with reduced motion keeps each crop still', () => {
  const plan = ok({ ...base, style: 'picksSlideshow', reducedMotion: true, sources: [photo, photo] });
  const firstCrops = plan.frames.filter((f) => f.blend === 'none' && f.a.source === 0).map((f) => f.a.crop);
  assert.ok(firstCrops.length > 10);
  for (const c of firstCrops) assert.deepEqual(c, firstCrops[0]);
});

test('overlay rows fade in only at the end and motion has finished by then', () => {
  const plan = ok({ ...base, overlayRows: 2, durationSeconds: 10 });
  const firstOverlay = plan.frames.findIndex((f) => f.overlayOpacity > 0);
  assert.ok(firstOverlay > 0 && plan.frames[firstOverlay].timeSeconds >= 8 - 1e-9);
  assert.equal(plan.frames[plan.frameCount - 1].overlayOpacity, 1);
  const crops = plan.frames.slice(firstOverlay).map((f) => f.a.crop);
  for (const c of crops) assert.deepEqual(c, crops[0]);
  assert.ok(ok(base).frames.every((f) => f.overlayOpacity === 0));
});

test('a subject wider than any crop of the shape is reported', () => {
  const wide: Rect = { x: 100, y: 1800, width: 5800, height: 300 };
  const plan = ok({ ...base, sources: [{ ...photo, subject: wide }] });
  assert.ok(plan.notices.includes('video.notice.subjectLargerThanShape'));
  for (const f of plan.frames) assert.ok(inside(f.a.crop, photo));
});

test('Picks slideshow: the last pick has stopped drifting before the overlay rows fade in', () => {
  const picks = [{ width: 6000, height: 4000 }, { width: 6000, height: 4000 }];
  for (const easing of ['calm', 'lively'] as const) {
    const plan = ok({ style: 'picksSlideshow', shape: '9:16', durationSeconds: 10, easing, overlayRows: 2, sources: picks });
    const firstOverlay = plan.frames.findIndex((f) => f.overlayOpacity > 0);
    assert.ok(firstOverlay > 0 && plan.frames[firstOverlay].timeSeconds >= 8 - 1e-9);
    const under = plan.frames.slice(firstOverlay);
    for (const f of under) {
      assert.equal(f.blend, 'none');
      assert.equal(f.a.source, picks.length - 1);
      assert.deepEqual(f.a.crop, under[0].a.crop);
    }
    // It did drift before then: the last pick's crop at the start of its slot differs from the held one.
    const lastSlide = plan.frames.filter((f) => f.blend === 'none' && f.a.source === picks.length - 1);
    assert.notDeepEqual(lastSlide[0].a.crop, under[0].a.crop);
  }
});

test('the plan records each source picture size, in source order', () => {
  assert.deepEqual(ok(base).sources, [photo]);
  const small = { width: 3000, height: 2000 };
  assert.deepEqual(ok({ ...base, style: 'picksSlideshow', sources: [photo, small, photo] }).sources, [photo, small, photo]);
  assert.deepEqual(ok({ ...base, style: 'beforeAfterWipe', sources: [photo, photo, small] }).sources, [photo, photo]);
});
