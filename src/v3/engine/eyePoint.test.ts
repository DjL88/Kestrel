import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSubjectClassical } from '../../core/classicalSubject';
import { orientFocusArea } from '../../core/cameraFocus';
import { compactSubject, eyeInSubject, eyeSearchRegion, eyeZoomTarget, focusSearchBox, trustedSubjectBox } from './eyePoint';
import { focusBoxFrom } from './helpers';
import { fitRatio, fittedSize, panForNavigator, scaleForPercent, visibleRect } from '../ui/canvasView';
import type { V3AutoResult, V3Box, V3Found, V3SubjectResult } from '../contract';

// Synthetic birds only (drawn here, no one's photo): a textured mid-grey body and head on a soft, smooth background,
// found by the classical subject finder exactly as the edit worker finds it, then searched for an eye.
const W = 512, H = 342;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

interface Drawn { rgba: Uint8ClampedArray; eye: { x: number; y: number; r: number } | null }

function drawBird({ seed = 1, eye = true, catchlight = true, cx = 0.48, cy = 0.56 }: { seed?: number; eye?: boolean; catchlight?: boolean; cx?: number; cy?: number } = {}): Drawn {
  const rand = rng(seed);
  const rgba = new Uint8ClampedArray(W * H * 4);
  const bx = cx * W, by = cy * H, rx = 0.17 * W, ry = 0.2 * H;
  const hx = bx + rx * 0.85, hy = by - ry * 0.95, hr = 0.07 * W;
  const ex = hx + hr * 0.3, ey = hy - hr * 0.1, er = Math.max(3, hr * 0.17);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      // A soft, smooth background (out of focus green-grey).
      let r = 110 + 30 * (y / H), g = 135 + 20 * (x / W), b = 105;
      const inBody = ((x - bx) / rx) ** 2 + ((y - by) / ry) ** 2 <= 1;
      const inHead = Math.hypot(x - hx, y - hy) <= hr;
      if (inBody || inHead) {
        // Fine feather texture: sharp, so the classical finder sees it in focus.
        const t = 18 * (rand() - 0.5) + 6 * Math.sin(x * 1.3) * Math.cos(y * 1.1);
        r = 150 + t; g = 135 + t; b = 120 + t;
      }
      if (eye && Math.hypot(x - ex, y - ey) <= er) { r = 18; g = 16; b = 16; }
      if (eye && catchlight && Math.hypot(x - (ex - er * 0.3), y - (ey - er * 0.3)) <= Math.max(1, er * 0.3)) { r = 245; g = 245; b = 245; }
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  return { rgba, eye: eye ? { x: ex / W, y: ey / H, r: er / W } : null };
}

const subjectOf = (rgba: Uint8ClampedArray) => findSubjectClassical({ rgba, width: W, height: H });

test('eye point: a dark round eye with a catchlight in the classical subject is found where it was drawn', () => {
  const bird = drawBird();
  const subject = subjectOf(bird.rgba);
  assert.ok(subject && subject.confidence !== 'low', 'the classical subject is found');
  const eye = eyeInSubject(bird.rgba, W, H, subject);
  assert.ok(eye, 'an eye is found');
  const off = Math.hypot((eye.x - bird.eye!.x) * W, (eye.y - bird.eye!.y) * H);
  assert.ok(off <= 3 * bird.eye!.r * W, `within three eye radii (${off.toFixed(1)} px)`);
  assert.equal(eye.confidence, 'likely');
  assert.equal(eye.within, 'subject', 'a compact classical subject holds the search');
  assert.ok(compactSubject(subject));
});

test('eye point: no eye drawn, no eye claimed', () => {
  const bird = drawBird({ eye: false, seed: 2 });
  const subject = subjectOf(bird.rgba);
  assert.ok(subject, 'the classical subject is found');
  assert.equal(eyeInSubject(bird.rgba, W, H, subject), null);
});

test('eye point: never searched without a region known to be the animal, and says it did not look', () => {
  const bird = drawBird();
  assert.equal(eyeInSubject(bird.rgba, W, H, null), undefined);
  const subject = subjectOf(bird.rgba)!;
  assert.equal(eyeInSubject(bird.rgba, W, H, { ...subject, confidence: 'low' }), undefined, 'an unsure subject is not searched: not "none found"');
  assert.equal(eyeInSubject(bird.rgba, W, H, { ...subject, weights: subject.weights.subarray(1) }), undefined, 'mismatched weights are refused');
  assert.equal(eyeInSubject(bird.rgba.subarray(4), W, H, subject), undefined, 'short pixels are refused');
});


// ---------------------------------------------------------------- the owner's case (1 Dec 2026)

/**
 * A small bird on a broad, sharp, textured bank (moss and stones) with one dark round stone that has a bright fleck on
 * it: what the classical finder takes for "the subject" on a real dipper photo, and where the old eye search went.
 */
function drawBank(seed = 5): { rgba: Uint8ClampedArray; eye: { x: number; y: number }; stone: { x: number; y: number }; bird: V3Box; head: V3Box } {
  const rand = rng(seed);
  const rgba = new Uint8ClampedArray(W * H * 4);
  const bx = 0.72 * W, by = 0.34 * H, rx = 0.06 * W, ry = 0.08 * H;
  const hx = bx + rx * 0.8, hy = by - ry * 0.9, hr = 0.03 * W;
  const ex = hx + hr * 0.3, ey = hy - hr * 0.1, er = 3;
  const sx = 0.3 * W, sy = 0.7 * H, sr = 6;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      // Upper band: smooth water. Below a wavy line: a sharp mossy bank over most of the frame.
      let r = 90, g = 110, b = 125;
      if (y > H * (0.45 + 0.05 * Math.sin(x / 40))) {
        const t = 40 * (rand() - 0.5) + 14 * Math.sin(x * 0.9) * Math.cos(y * 0.7);
        r = 80 + t; g = 120 + t; b = 60 + t;
      }
      const inBird = ((x - bx) / rx) ** 2 + ((y - by) / ry) ** 2 <= 1 || Math.hypot(x - hx, y - hy) <= hr;
      if (inBird) { const t = 10 * (rand() - 0.5); r = 105 + t; g = 95 + t; b = 90 + t; }
      if (Math.hypot(x - ex, y - ey) <= er) { r = 15; g = 14; b = 14; }
      if (Math.hypot(x - (ex - 1), y - (ey - 1)) <= 1) { r = 240; g = 240; b = 240; }
      if (Math.hypot(x - sx, y - sy) <= sr) { r = 12; g = 12; b = 12; }
      if (Math.hypot(x - (sx - 2), y - (sy - 2)) <= 1.2) { r = 235; g = 235; b = 235; }
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  const bird = { x: (bx - rx) / W, y: (hy - hr) / H, w: (hx + hr - (bx - rx)) / W, h: (by + ry - (hy - hr)) / H };
  const head = { x: (hx - hr) / W, y: (hy - hr) / H, w: (2 * hr) / W, h: (2 * hr) / H };
  return { rgba, eye: { x: ex / W, y: ey / H }, stone: { x: sx / W, y: sy / H }, bird, head };
}

const far = (a: { x: number; y: number }, b: { x: number; y: number }, px: number) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H) > px;

test('eye point (owner, 1 Dec): a broad sharp bank is never searched for an eye, so the dark stone on it is never "the eye"', () => {
  const scene = drawBank();
  const classical = subjectOf(scene.rgba);
  if (classical && !compactSubject(classical)) {
    assert.equal(eyeInSubject(scene.rgba, W, H, classical), undefined, 'a broad classical subject is not searched: "not looked", never a guess');
  }
  // Whatever the classical finder made of it, no eye is ever put on the stone.
  const anyEye = eyeInSubject(scene.rgba, W, H, classical);
  if (anyEye) assert.ok(far(anyEye, scene.stone, 12), 'never on the stone');
  // With a model detector's box on the bird, the search stays inside the bird.
  const detected = eyeInSubject(scene.rgba, W, H, classical, { detectorBox: scene.bird });
  if (detected) {
    assert.equal(detected.within, 'detector');
    assert.ok(!far(detected, scene.eye, 8), `on the drawn eye (${JSON.stringify(detected)})`);
  }
  // With the camera's AF box on the head, the same.
  const atFocus = eyeInSubject(scene.rgba, W, H, classical, { focusBox: scene.head });
  assert.ok(atFocus !== undefined, 'the AF area is searched');
  if (atFocus) {
    assert.equal(atFocus.within, 'focus');
    assert.ok(!far(atFocus, scene.eye, 8), `on the drawn eye (${JSON.stringify(atFocus)})`);
  }
  assert.ok(detected || atFocus, 'the drawn eye is found from at least one trusted region');
});

test('eye point: regions are tried best first (outline, detector box, AF area, compact subject)', () => {
  const weights = new Float32Array(W * H).fill(1);
  const compact = { weights, box: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, confidence: 'medium' as const, coverage: 0.05, method: 'sharp-region' };
  const broad = { ...compact, box: { x: 0, y: 0.3, w: 1, h: 0.7 }, coverage: 0.4 };
  const outline = { ...compact, method: 'subject-outline' };
  const detectorBox = { x: 0.1, y: 0.1, w: 0.1, h: 0.1 };
  const focusBox = { x: 0.8, y: 0.8, w: 0.02, h: 0.02 };
  assert.equal(eyeSearchRegion(outline, { detectorBox, focusBox }, W, H)?.within, 'outline');
  assert.equal(eyeSearchRegion(compact, { detectorBox, focusBox }, W, H)?.within, 'detector');
  assert.equal(eyeSearchRegion(compact, { focusBox }, W, H)?.within, 'focus');
  assert.equal(eyeSearchRegion(compact, {}, W, H)?.within, 'subject');
  assert.equal(eyeSearchRegion(broad, {}, W, H), null, 'a broad sharp region is not the animal');
  assert.equal(eyeSearchRegion({ ...outline, confidence: 'low' }, {}, W, H), null, 'an unsure outline is not used');
  assert.equal(eyeSearchRegion(null, {}, W, H), null);
  // The detector's region covers its box (a little wider) and nothing far outside it.
  const region = eyeSearchRegion(null, { detectorBox }, W, H)!;
  assert.equal(region.weights[Math.round(0.15 * H) * W + Math.round(0.15 * W)], 1);
  assert.equal(region.weights[Math.round(0.5 * H) * W + Math.round(0.5 * W)], 0);
});

test('eye point: the AF search area is the AF box grown, at least 8% of the long edge, and stays in the frame', () => {
  const tiny = focusSearchBox({ x: 0.5, y: 0.5, w: 0.01, h: 0.01 }, 1.5);
  assert.ok(Math.abs(tiny.w - 0.08) < 1e-9 && Math.abs(tiny.h - 0.12) < 1e-9, JSON.stringify(tiny));
  const big = focusSearchBox({ x: 0.4, y: 0.4, w: 0.1, h: 0.1 }, 1);
  assert.ok(Math.abs(big.w - 0.25) < 1e-9 && Math.abs(big.x - 0.325) < 1e-9, JSON.stringify(big));
  const corner = focusSearchBox({ x: 0, y: 0, w: 0.04, h: 0.04 }, 1);
  assert.ok(corner.x === 0 && corner.y === 0 && corner.w <= 0.1 && corner.h <= 0.1, JSON.stringify(corner));
});

// ---------------------------------------------------------------- the zoom target

const subjectResult = (eye: V3SubjectResult['eye'], extra: Partial<V3SubjectResult> = {}): V3SubjectResult => ({
  grid: { w: 1, h: 1, data: '' } as V3SubjectResult['grid'], box: { x: 0.2, y: 0.4, w: 0.2, h: 0.4 }, confidence: 'medium',
  method: 'focus-and-separation', coverage: 0.08, eye, ...extra,
});
const broadResult = (eye: V3SubjectResult['eye']) => subjectResult(eye, { box: { x: 0, y: 0.45, w: 0.93, h: 0.55 }, coverage: 0.4, method: 'sharp-region' });

const near = (t: { x: number; y: number; on: string }) => ({ x: Math.round(t.x * 1000) / 1000, y: Math.round(t.y * 1000) / 1000, on: t.on });

const done = (subject: V3SubjectResult | null) => ({
  status: 'ready' as const, auto: { subject } as V3AutoResult,
});
const box = { x: 0.6, y: 0.6, w: 0.2, h: 0.2 };
const detector = (b: V3Box): Pick<V3Found, 'subject'> => ({ subject: { box: b, source: 'detector', confidence: 'medium' } });

test('zoom target: a likely eye from a trusted region, else the subject centre, else the camera focus box, else the middle', () => {
  assert.deepEqual(eyeZoomTarget(done(subjectResult({ x: 0.31, y: 0.45, confidence: 'likely', within: 'subject' })), null), { x: 0.31, y: 0.45, on: 'eye' });
  assert.deepEqual(near(eyeZoomTarget(done(subjectResult(null)), null)), { x: 0.3, y: 0.6, on: 'subject' });
  assert.deepEqual(near(eyeZoomTarget(done(null), box)), { x: 0.7, y: 0.7, on: 'focus' });
  assert.deepEqual(eyeZoomTarget(done(null), null), { x: 0.5, y: 0.5, on: 'middle' });
  assert.equal(eyeZoomTarget(done(subjectResult({ x: Number.NaN, y: 0.4, confidence: 'likely', within: 'subject' })), null).on, 'subject',
    'a broken point is not an eye');
});

test('zoom target (owner, 1 Dec): a possible eye, or one from before regions were recorded, is never zoomed to', () => {
  assert.deepEqual(near(eyeZoomTarget(done(subjectResult({ x: 0.31, y: 0.45, confidence: 'possible', within: 'subject' })), null)), { x: 0.3, y: 0.6, on: 'subject' });
  assert.equal(eyeZoomTarget(done(subjectResult({ x: 0.31, y: 0.45, confidence: 'likely' })), null).on, 'subject', 'an old eye with no region');
  const odd = { x: 0.31, y: 0.45, confidence: 'sure', within: 'subject' } as unknown as V3SubjectResult['eye'];
  assert.equal(eyeZoomTarget(done(subjectResult(odd)), null).on, 'subject');
});

test('zoom target (owner, 1 Dec): a broad classical "subject" (the bank behind the bird) is never centred on', () => {
  // An old result: a 'possible' eye on the bank inside a broad sharp region. Not the eye, not the subject.
  assert.deepEqual(near(eyeZoomTarget(done(broadResult({ x: 0.12, y: 0.93, confidence: 'possible' })), null)), { x: 0.5, y: 0.5, on: 'middle' });
  assert.deepEqual(near(eyeZoomTarget(done(broadResult(undefined)), box)), { x: 0.7, y: 0.7, on: 'focus' }, 'the AF point is used instead');
  // A model's box on the bird wins over all of it.
  assert.deepEqual(near(eyeZoomTarget(done(broadResult(null)), box, detector({ x: 0.3, y: 0.4, w: 0.26, h: 0.48 }))), { x: 0.43, y: 0.64, on: 'subject' });
});

test('zoom target: a subject whose eye was not looked for is never "no eye found"', () => {
  assert.deepEqual(near(eyeZoomTarget(done(subjectResult(undefined)), null)), { x: 0.3, y: 0.6, on: 'subjectNotLooked' });
});

test('zoom target: before the automatic edit has finished, or when it failed, nothing is said to be missing', () => {
  for (const status of ['queued', 'developing', 'editing'] as const) {
    assert.deepEqual(near(eyeZoomTarget({ status, auto: null }, box)), { x: 0.7, y: 0.7, on: 'focusStillLooking' }, status);
    assert.deepEqual(eyeZoomTarget({ status, auto: null }, null), { x: 0.5, y: 0.5, on: 'middleStillLooking' }, status);
    // The pipeline's model box is already known: centred there, and no eye is said to be missing.
    assert.deepEqual(near(eyeZoomTarget({ status, auto: null }, box, detector({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }))), { x: 0.2, y: 0.2, on: 'subjectNotLooked' }, status);
  }
  for (const status of ['failed', 'none'] as const) {
    assert.deepEqual(near(eyeZoomTarget({ status, auto: null }, box)), { x: 0.7, y: 0.7, on: 'focusNotLooked' }, status);
    assert.deepEqual(eyeZoomTarget({ status, auto: null }, null), { x: 0.5, y: 0.5, on: 'middleNotLooked' }, status);
  }
  assert.equal(eyeZoomTarget(undefined, null).on, 'middleNotLooked', 'no photo state: nothing was looked for');
  assert.equal(eyeZoomTarget({ status: 'failed', auto: { subject: subjectResult(null) } as V3AutoResult }, null).on, 'subject');
});

test('zoom target: subject boxes are trusted best first (outline, detector, AF point, compact classical)', () => {
  const outlined = { subject: subjectResult(null, { method: 'subject-outline', box: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 } }) };
  assert.equal(trustedSubjectBox(outlined, detector(box), box)?.from, 'outline');
  assert.equal(trustedSubjectBox({ subject: subjectResult(null) }, { subject: { box, source: 'outline', confidence: 'high' } }, null)?.from, 'outline');
  assert.equal(trustedSubjectBox({ subject: subjectResult(null) }, detector(box), box)?.from, 'detector');
  assert.equal(trustedSubjectBox({ subject: subjectResult(null) }, { subject: { box, source: 'detector', confidence: 'low' } }, box)?.from, 'focus', 'an unsure detector box is not used');
  assert.equal(trustedSubjectBox({ subject: subjectResult(null) }, { subject: { box, source: 'focus-point', confidence: 'low' } }, null)?.from, 'subject');
  assert.equal(trustedSubjectBox({ subject: broadResult(null) }, null, null), null);
});

// ---------------------------------------------------------------- coordinates: one point, every size and orientation

test('coordinates: an eye point (fractions of the upright picture) lands on the same place at preview, half and full size', () => {
  const frame = { width: 1280, height: 760 };
  const point = { x: 0.485, y: 0.458 };
  for (const pixels of [{ width: 1024, height: 683 }, { width: 3024, height: 2016 }, { width: 6048, height: 4032 }, { width: 4032, height: 6048 }, { width: 2016, height: 3024 }]) {
    const ratio = fitRatio(frame, pixels);
    const scale = scaleForPercent(1, ratio);
    const pan = panForNavigator(point.x, point.y, scale, frame, fittedSize(pixels, ratio), ratio);
    const seen = visibleRect(frame, pixels, scale, pan)!;
    const centre = { x: (seen.x + seen.width / 2) / pixels.width, y: (seen.y + seen.height / 2) / pixels.height };
    // Centred on the point, to a pixel, unless the view is held against the picture's edge.
    if (seen.width < pixels.width) assert.ok(Math.abs(centre.x - point.x) * pixels.width < 1.01, `x at ${pixels.width}×${pixels.height}: ${centre.x}`);
    if (seen.height < pixels.height) assert.ok(Math.abs(centre.y - point.y) * pixels.height < 1.01, `y at ${pixels.width}×${pixels.height}: ${centre.y}`);
    assert.ok(seen.x <= point.x * pixels.width && point.x * pixels.width <= seen.x + seen.width, 'the point is in view');
    assert.ok(seen.y <= point.y * pixels.height && point.y * pixels.height <= seen.y + seen.height, 'the point is in view');
  }
});

test('coordinates: the camera AF box turned upright for every EXIF orientation still holds the same sensor point', () => {
  // A sensor point, and the AF box round it, as the camera records them (unrotated sensor fractions).
  const sensor = { x: 0.7, y: 0.25 };
  const area = { x: 0.68, y: 0.23, width: 0.04, height: 0.04 };
  // Where that sensor point is in the upright picture for each orientation (the EXIF definitions).
  const upright: Record<number, { x: number; y: number }> = {
    1: { x: sensor.x, y: sensor.y }, 2: { x: 1 - sensor.x, y: sensor.y }, 3: { x: 1 - sensor.x, y: 1 - sensor.y }, 4: { x: sensor.x, y: 1 - sensor.y },
    5: { x: sensor.y, y: sensor.x }, 6: { x: 1 - sensor.y, y: sensor.x }, 7: { x: 1 - sensor.y, y: 1 - sensor.x }, 8: { x: sensor.y, y: 1 - sensor.x },
  };
  for (let orientation = 1; orientation <= 8; orientation += 1) {
    const focus = focusBoxFrom(orientFocusArea(area, orientation))!;
    const p = upright[orientation];
    assert.ok(focus.x <= p.x && p.x <= focus.x + focus.w && focus.y <= p.y && p.y <= focus.y + focus.h, `orientation ${orientation}: ${JSON.stringify(focus)}`);
    // The AF search area round it holds it too, whatever the picture's shape after turning.
    const aspect = orientation >= 5 ? 2 / 3 : 3 / 2;
    const search = focusSearchBox(focus, aspect);
    assert.ok(search.x <= p.x && p.x <= search.x + search.w && search.y <= p.y && p.y <= search.y + search.h, `search, orientation ${orientation}`);
  }
});
