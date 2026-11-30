import assert from 'node:assert/strict';
import test from 'node:test';
import { compareBurst, estimateShift, type BurstFrame } from './burstCompare';
import type { CullMeasures } from './cullSignals';

const M = (over: Partial<CullMeasures> = {}): CullMeasures => ({
  peakSharpness: 0.7, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2,
  separation: 0.5, dhash: '0123456789abcdef', meanLab: [0.6, 0, 0], ...over,
});
const F = (id: string, over: Partial<BurstFrame> = {}, m: Partial<CullMeasures> = {}): BurstFrame => ({
  id, order: Number(id.replace(/\D/g, '')) || 0, score: 60, measures: M(m), width: 6000, height: 4000, ...over,
});

test('empty and single-frame bursts', () => {
  assert.deepEqual(compareBurst([]).status, 'empty');
  const one = compareBurst([F('f1', { subjectBox: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, subjectConfidence: 'high' })]);
  assert.equal(one.status, 'single');
  assert.equal(one.verdict, 'single');
  assert.equal(one.frames.length, 1);
  assert.deepEqual(one.frames[0].reasons, []);
  assert.deepEqual(one.frames[0].crop, { x: 2744, y: 1744, w: 512, h: 512 });
  assert.ok(one.notes.includes('burstEyesUnknown'));
});

test('picks top three by score, same 100% crop size, centred on each subject', () => {
  const frames = [1, 2, 3, 4, 5].map((n) => F(`f${n}`, { score: 50 + n * 5, subjectBox: { x: 0.1 * n, y: 0.3, w: 0.1, h: 0.2 }, subjectConfidence: 'medium' }));
  const r = compareBurst(frames, { w: 400, h: 300 });
  assert.equal(r.of, 5);
  assert.deepEqual(r.frames.map((f) => f.id), ['f5', 'f4', 'f3']);
  for (const f of r.frames) { assert.equal(f.crop.w, 400); assert.equal(f.crop.h, 300); assert.equal(f.anchor, 'subject'); }
  // f5 subject centre x = 0.55 → 3300 px; crop x = 3100.
  assert.equal(r.frames[0].crop.x, 3100);
  assert.equal(r.verdict, 'clear');
});

test('crops stay inside the frame and never exceed it', () => {
  const r = compareBurst([F('f1', { width: 300, height: 200, subjectBox: { x: 0.9, y: 0.9, w: 0.1, h: 0.1 } })], { w: 512, h: 512 });
  assert.deepEqual(r.frames[0].crop, { x: 0, y: 0, w: 300, h: 200 });
});

test('all-equal scores are too close to call, and never decided', () => {
  const r = compareBurst([F('f1'), F('f2'), F('f3')]);
  assert.equal(r.verdict, 'tooCloseToCall');
  assert.deepEqual(r.frames[0].reasons, ['burstReasonTooClose']);
  assert.deepEqual(r.frames[1].reasons, ['burstReasonTooClose']);
  assert.ok(r.notes.includes('burstSubjectUnknown'));
  assert.equal(r.frames.length, 3);
});

test('reasons: sharper on the subject only when the AF box is known everywhere', () => {
  const box = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
  const withFocus = compareBurst([
    F('f1', { score: 80, focusBox: box }, { focusSharpness: 0.9 }),
    F('f2', { score: 70, focusBox: box }, { focusSharpness: 0.6 }),
  ]);
  assert.equal(withFocus.frames[0].reasons[0], 'burstReasonSharperSubject');
  const without = compareBurst([F('f1', { score: 80 }, { peakSharpness: 0.9 }), F('f2', { score: 70 }, { peakSharpness: 0.6 })]);
  assert.equal(without.frames[0].reasons[0], 'burstReasonSharperOverall');
  assert.ok(!without.frames[0].reasons.includes('burstReasonSharperSubject'));
});

test('reasons: not cut, faster shutter, better light, at most three, no eye claims', () => {
  const r = compareBurst([
    F('f1', { score: 85, subjectBox: { x: 0.3, y: 0.3, w: 0.3, h: 0.3 }, subjectConfidence: 'high', exposureTimeSec: 1 / 2000 }, { peakSharpness: 0.9, exposure: 0.9, noise: 1, subjectTone: 0.5 }),
    F('f2', { score: 60, subjectBox: { x: 0, y: 0.3, w: 0.3, h: 0.3 }, subjectConfidence: 'high', exposureTimeSec: 1 / 500 }, { peakSharpness: 0.7, exposure: 0.6, noise: 3 }),
    F('f3', { score: 55, subjectBox: { x: 0.7, y: 0.3, w: 0.3, h: 0.3 }, subjectConfidence: 'high', exposureTimeSec: 1 / 500 }, { peakSharpness: 0.7, exposure: 0.6, noise: 3 }),
  ]);
  const reasons = r.frames[0].reasons;
  assert.equal(reasons.length, 3);
  assert.deepEqual(reasons, ['burstReasonSharperOverall', 'burstReasonNotCut', 'burstReasonBetterLightSubject']);
  assert.ok(r.frames.every((f) => f.reasons.every((k) => !/eye/i.test(k))));
  assert.ok(r.notes.includes('burstEyesUnknown'));
  // The worse frames have nothing to claim.
  assert.deepEqual(r.frames[2].reasons, []);
});

test("the person's stars rank first and settle the verdict; rejected frames are ranked last but still shown", () => {
  const r = compareBurst([F('f1', { score: 90, decision: 'reject' }), F('f2', { score: 40, rating: 3 }), F('f3', { score: 70 })]);
  assert.deepEqual(r.frames.map((f) => f.id), ['f2', 'f3', 'f1']);
  assert.equal(r.verdict, 'clear');
  assert.equal(r.frames[0].reasons[0], 'burstReasonYourChoice');
});

test('frames without their own box are aligned by the measured shift', () => {
  const W = 48, H = 32;
  const scene = (ox: number) => {
    const data = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data[y * W + x] = ((x - ox) * 37 + y * 11) % 7 < 3 ? 40 : 200 - ((x - ox) * 3 + y * 5) % 50;
    return { data, width: W, height: H };
  };
  const shift = estimateShift(scene(0), scene(4));
  assert.deepEqual(shift, { dx: 4 / W, dy: 0 });
  const r = compareBurst([
    F('f1', { score: 80, subjectBox: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, subjectConfidence: 'high', grey: scene(0) }),
    F('f2', { score: 70, grey: scene(4) }, { dhash: '0123456789abcdee' }),
  ], { w: 600, h: 400 });
  assert.equal(r.frames[1].anchor, 'aligned');
  assert.equal(r.frames[1].crop.x, Math.round((0.5 + 4 / W) * 6000 - 300));
});

test('a changed picture is not aligned by guesswork', () => {
  const r = compareBurst([
    F('f1', { score: 80, subjectBox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, subjectConfidence: 'high' }),
    F('f2', { score: 70 }, { dhash: 'fedcba9876543210' }),
  ]);
  assert.equal(r.frames[1].anchor, 'centre');
  assert.ok(r.notes.includes('burstSomeNotAligned'));
  // Same framing (near-duplicate hash) reuses the reference place.
  const same = compareBurst([
    F('f1', { score: 80, subjectBox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, subjectConfidence: 'high' }),
    F('f2', { score: 70 }),
  ]);
  assert.equal(same.frames[1].anchor, 'sameFraming');
});

test('low-confidence subject boxes are not used to place crops', () => {
  const r = compareBurst([F('f1', { subjectBox: { x: 0, y: 0, w: 0.1, h: 0.1 }, subjectConfidence: 'low' })]);
  assert.equal(r.frames[0].anchor, 'centre');
});

test('estimateShift refuses flat or mismatched thumbnails', () => {
  const flat = { data: new Uint8Array(32 * 32).fill(100), width: 32, height: 32 };
  assert.equal(estimateShift(flat, flat), null);
  assert.equal(estimateShift(flat, { data: new Uint8Array(16 * 16), width: 16, height: 16 }), null);
});

test('odd input never throws and duplicates count once', () => {
  const r = compareBurst([F('f1'), F('f1'), null as unknown as BurstFrame, F('f2', { score: Number.NaN, width: Number.NaN })]);
  assert.equal(r.of, 2);
  assert.equal(r.frames[1].crop.w, 1);
});
