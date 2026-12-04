import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseUprightLines, lumaFromRgba, proposeUpright } from './uprightLines';

const W = 240, H = 160;

/** Synthetic scene: dark sky over light ground split by a horizon tilted by `deg` (screen degrees, y down). */
function horizon(deg: number) {
  const luma = new Float32Array(W * H);
  const t = Math.tan(deg * Math.PI / 180);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) luma[y * W + x] = y > H / 2 + (x - W / 2) * t ? 0.8 : 0.2;
  return luma;
}

/** Two thin dark poles on a light background, each leaning by its own angle from vertical. */
function poles(leftLean: number, rightLean: number) {
  const luma = new Float32Array(W * H).fill(0.85);
  for (const [x0, lean] of [[70, leftLean], [170, rightLean]] as const) {
    const t = Math.tan(lean * Math.PI / 180);
    for (let y = 0; y < H; y++) {
      const xc = x0 + (y - H / 2) * t;
      for (let x = Math.floor(xc - 3); x <= Math.ceil(xc + 3); x++) if (x >= 0 && x < W && Math.abs(x - xc) <= 3) luma[y * W + x] = 0.1;
    }
  }
  return luma;
}

test('a tilted horizon gives a level proposal that undoes the tilt', () => {
  for (const deg of [-6, -2, 3, 8]) {
    const p = proposeUpright(analyseUprightLines(horizon(deg), W, H), 'level');
    assert.equal(p.kind, 'rotate');
    if (p.kind === 'rotate') assert.ok(Math.abs(p.straighten + deg) <= 0.5, `deg ${deg}: ${p.straighten}`);
  }
});

test('a level horizon proposes no turn', () => {
  const p = proposeUpright(analyseUprightLines(horizon(0), W, H), 'level');
  assert.equal(p.kind, 'rotate');
  if (p.kind === 'rotate') assert.ok(Math.abs(p.straighten) <= 0.3);
});

test('leaning verticals give a vertical proposal, and converging ones report keystone without correcting it', () => {
  const lean = proposeUpright(analyseUprightLines(poles(4, 4), W, H), 'vertical');
  assert.equal(lean.kind, 'rotate');
  if (lean.kind === 'rotate') {
    assert.ok(Math.abs(Math.abs(lean.straighten) - 4) <= 0.6, `${lean.straighten}`);
    assert.ok(lean.keystoneDegrees !== null && lean.keystoneDegrees <= 0.6);
  }
  const conv = proposeUpright(analyseUprightLines(poles(3, -3), W, H), 'vertical');
  if (conv.kind === 'rotate') assert.ok((conv.keystoneDegrees ?? 0) >= 4, `${conv.keystoneDegrees}`);
});

test('a flat or noisy picture with no strong lines is Unknown, never a guess', () => {
  const flat = new Float32Array(W * H).fill(0.5);
  assert.deepEqual(proposeUpright(analyseUprightLines(flat, W, H), 'level'), { kind: 'unknown', reason: 'no-lines' });
  let s = 7;
  const noise = new Float32Array(W * H).map(() => { s = (s * 1664525 + 1013904223) >>> 0; return 0.4 + 0.2 * (s / 2 ** 32); });
  assert.equal(proposeUpright(analyseUprightLines(noise, W, H), 'level').kind, 'unknown');
  assert.equal(proposeUpright(analyseUprightLines(flat, 8, 8), 'vertical').kind, 'unknown');
});

test('luma from RGBA bytes', () => {
  const l = lumaFromRgba(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1);
  assert.ok(Math.abs(l[0] - 1) < 1e-6 && l[1] === 0);
});
