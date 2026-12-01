import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSubjectClassical } from '../../core/classicalSubject';
import { eyeInSubject, eyeZoomTarget } from './eyePoint';
import type { V3AutoResult, V3SubjectResult } from '../contract';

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
  assert.ok(eye.confidence === 'likely' || eye.confidence === 'possible');
});

test('eye point: no eye drawn, no eye claimed', () => {
  const bird = drawBird({ eye: false, seed: 2 });
  const subject = subjectOf(bird.rgba);
  assert.ok(subject, 'the classical subject is found');
  assert.equal(eyeInSubject(bird.rgba, W, H, subject), null);
});

test('eye point: never searched without a subject, or with one too unsure for local edits, and says it did not look', () => {
  const bird = drawBird();
  assert.equal(eyeInSubject(bird.rgba, W, H, null), undefined);
  const subject = subjectOf(bird.rgba)!;
  assert.equal(eyeInSubject(bird.rgba, W, H, { ...subject, confidence: 'low' }), undefined, 'an unsure subject is not searched: not "none found"');
  assert.equal(eyeInSubject(bird.rgba, W, H, { ...subject, weights: subject.weights.subarray(1) }), undefined, 'mismatched weights are refused');
  assert.equal(eyeInSubject(bird.rgba.subarray(4), W, H, subject), undefined, 'short pixels are refused');
});

const subjectResult = (eye: V3SubjectResult['eye']): V3SubjectResult => ({
  grid: { w: 1, h: 1, data: '' } as V3SubjectResult['grid'], box: { x: 0.2, y: 0.4, w: 0.2, h: 0.4 }, confidence: 'medium',
  method: 'focus-and-separation', coverage: 0.08, eye,
});

const near = (t: { x: number; y: number; on: string }) => ({ x: Math.round(t.x * 1000) / 1000, y: Math.round(t.y * 1000) / 1000, on: t.on });

const done = (subject: V3SubjectResult | null) => ({
  status: 'ready' as const, auto: { subject } as V3AutoResult,
});
const box = { x: 0.6, y: 0.6, w: 0.2, h: 0.2 };

test('zoom target: the eye when one was found, else the subject centre, else the camera focus box, else the middle', () => {
  assert.deepEqual(eyeZoomTarget(done(subjectResult({ x: 0.31, y: 0.45, confidence: 'likely' })), null), { x: 0.31, y: 0.45, on: 'eye' });
  assert.deepEqual(near(eyeZoomTarget(done(subjectResult(null)), null)), { x: 0.3, y: 0.6, on: 'subject' });
  assert.deepEqual(near(eyeZoomTarget(done(null), box)), { x: 0.7, y: 0.7, on: 'focus' });
  assert.deepEqual(eyeZoomTarget(done(null), null), { x: 0.5, y: 0.5, on: 'middle' });
  assert.deepEqual(eyeZoomTarget(done(subjectResult({ x: Number.NaN, y: 0.4, confidence: 'likely' })), null).on, 'subjectNotLooked',
    'a broken point is neither an eye nor "none found"');
});

test('zoom target: a possible eye is centred on but never called likely', () => {
  assert.deepEqual(eyeZoomTarget(done(subjectResult({ x: 0.31, y: 0.45, confidence: 'possible' })), null), { x: 0.31, y: 0.45, on: 'possibleEye' });
  const odd = { x: 0.31, y: 0.45, confidence: 'sure' } as unknown as V3SubjectResult['eye'];
  assert.equal(eyeZoomTarget(done(subjectResult(odd)), null).on, 'possibleEye', 'anything but "likely" is said as possible');
});

test('zoom target: a subject whose eye was not looked for is never "no eye found"', () => {
  assert.deepEqual(near(eyeZoomTarget(done(subjectResult(undefined)), box)), { x: 0.3, y: 0.6, on: 'subjectNotLooked' },
    'a result from before eyes were looked for, or an unsure subject, is neither an eye nor "none found"');
});

test('zoom target: before the automatic edit has finished, or when it failed, nothing is said to be missing', () => {
  for (const status of ['queued', 'developing', 'editing'] as const) {
    assert.deepEqual(near(eyeZoomTarget({ status, auto: null }, box)), { x: 0.7, y: 0.7, on: 'focusStillLooking' }, status);
    assert.deepEqual(eyeZoomTarget({ status, auto: null }, null), { x: 0.5, y: 0.5, on: 'middleStillLooking' }, status);
  }
  for (const status of ['failed', 'none'] as const) {
    assert.deepEqual(near(eyeZoomTarget({ status, auto: null }, box)), { x: 0.7, y: 0.7, on: 'focusNotLooked' }, status);
    assert.deepEqual(eyeZoomTarget({ status, auto: null }, null), { x: 0.5, y: 0.5, on: 'middleNotLooked' }, status);
  }
  assert.equal(eyeZoomTarget(undefined, null).on, 'middleNotLooked', 'no photo state: nothing was looked for');
  // An edit that failed after its analysis landed still has what the analysis found.
  assert.equal(eyeZoomTarget({ status: 'failed', auto: { subject: subjectResult(null) } as V3AutoResult }, null).on, 'subject');
});

test('zoom target: the pipeline\'s refined subject box (a model pack outline or detector box) centres a zoom with no eye', () => {
  const refined = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
  // Looked inside the classical subject and found none: centred on the refined box, said as "no eye found".
  assert.deepEqual(near(eyeZoomTarget(done(subjectResult(null)), box, refined)), { x: 0.2, y: 0.2, on: 'subject' });
  // The classical edit found no subject, so no eye was looked for: centred on the pipeline's box, never "no eye found".
  assert.deepEqual(near(eyeZoomTarget(done(null), box, refined)), { x: 0.2, y: 0.2, on: 'subjectNotLooked' });
  // An eye still wins over any box.
  assert.equal(eyeZoomTarget(done(subjectResult({ x: 0.31, y: 0.45, confidence: 'likely' })), box, refined).on, 'eye');
});
