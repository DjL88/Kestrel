import assert from 'node:assert/strict';
import test from 'node:test';
import { focusMatch, fuseSubject, squareAround, type BoxCandidate } from './subjectFusion.ts';

const det = (x: number, y: number, w: number, h: number, score: number, label = 'bird'): BoxCandidate => ({ box: { x, y, w, h }, score, label });

test('the detection holding the AF point wins over a stronger one elsewhere', () => {
  const background = det(0.6, 0.1, 0.3, 0.3, 0.95, 'bird');
  const aimed = det(0.1, 0.4, 0.2, 0.2, 0.7, 'bird');
  const fused = fuseSubject([background, aimed], { x: 0.18, y: 0.48, w: 0.04, h: 0.04 });
  assert.equal(fused.source, 'detector-at-focus');
  assert.deepEqual(fused.box, aimed.box);
  assert.equal(fused.agreesWithFocus, true);
  assert.deepEqual(fused.others, [background]);
});

test('of nested detections holding the AF point, the smallest (the subject, not its surroundings) is used', () => {
  const big = det(0, 0, 1, 1, 0.9, 'aeroplane');
  const small = det(0.4, 0.4, 0.2, 0.2, 0.6, 'bird');
  assert.deepEqual(fuseSubject([big, small], { x: 0.48, y: 0.48, w: 0.04, h: 0.04 }).box, small.box);
});

test('an AF box only overlapping a detection still chooses it', () => {
  const near = det(0.5, 0.5, 0.2, 0.2, 0.6);
  const far = det(0, 0, 0.1, 0.1, 0.9);
  const fused = fuseSubject([near, far], { x: 0.45, y: 0.45, w: 0.1, h: 0.1 });
  assert.deepEqual(fused.box, near.box);
  assert.equal(fused.source, 'detector-at-focus');
});

test('no detection at the AF point: the strongest is used, marked as disagreeing (never certain)', () => {
  const fused = fuseSubject([det(0.7, 0.7, 0.2, 0.2, 0.8)], { x: 0.1, y: 0.1, w: 0.05, h: 0.05 });
  assert.equal(fused.source, 'detector');
  assert.equal(fused.agreesWithFocus, false);
});

test('no detection: the AF box is the hint; neither: unknown stays unknown', () => {
  const af = { x: 0.3, y: 0.3, w: 0.1, h: 0.1 };
  assert.deepEqual(fuseSubject([], af), { box: af, label: null, score: 0, source: 'focus-point', agreesWithFocus: true, others: [] });
  assert.deepEqual(fuseSubject([det(0.1, 0.1, 0.2, 0.2, 0.3)], null), { box: null, label: null, score: 0, source: 'none', agreesWithFocus: null, others: [] });
  assert.equal(fuseSubject([det(0.1, 0.1, 0.2, 0.2, 0.9)], null).agreesWithFocus, null);
});

test('broken boxes and weak scores are ignored', () => {
  const fused = fuseSubject([det(Number.NaN, 0, 0.2, 0.2, 0.9), det(0.1, 0.1, -1, 0.2, 0.9), det(0.1, 0.1, 0.2, 0.2, 0.2)], { x: 2, y: 2, w: 1, h: 1 });
  assert.equal(fused.source, 'none');
});

test('focusMatch and squareAround', () => {
  assert.equal(focusMatch({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.2, y: 0.2, w: 0.1, h: 0.1 }), 1);
  assert.equal(focusMatch({ x: 0, y: 0, w: 0.1, h: 0.1 }, { x: 0.5, y: 0.5, w: 0.1, h: 0.1 }), 0);
  const square = squareAround({ x: 0.9, y: 0.4, w: 0.1, h: 0.2 }, 500, 300);
  assert.ok(square.x >= 0 && square.x + square.size <= 500 && square.y >= 0 && square.y + square.size <= 300);
  assert.ok(square.size >= 60, 'grown round the subject');
});
