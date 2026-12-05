import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPerspective, focalPixels, framingMap, hasPerspective, MAX_PERSPECTIVE, tiltFromConvergence } from './perspective';
import { analyseUprightLines, keystone, proposePerspective } from './uprightLines';

const W = 320, H = 240;

/** A scene of thin bright vertical and horizontal bars on a dark ground: a stand-in for a building front. */
function scene(): Float32Array {
  const luma = new Float32Array(W * H).fill(0.12);
  for (const x0 of [30, 90, 150, 210, 270]) for (let y = 0; y < H; y++) for (let x = x0; x < x0 + 3; x++) luma[y * W + x] = 0.95;
  for (const y0 of [30, 80, 130, 180, 210]) for (let x = 0; x < W; x++) for (let y = y0; y < y0 + 3; y++) luma[y * W + x] = 0.95;
  return luma;
}

/** Sample `from` through a framing map (bilinear), as the exports do. */
function remap(from: Float32Array, map: ReturnType<typeof framingMap>): Float32Array {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = map.source(x + 0.5 - W / 2, y + 0.5 - H / 2);
    if (!p) continue;
    const px = Math.min(W - 1, Math.max(0, p[0])), py = Math.min(H - 1, Math.max(0, p[1]));
    const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
    const fx = px - x0, fy = py - y0;
    out[y * W + x] = (from[y0 * W + x0] * (1 - fx) + from[y0 * W + x1] * fx) * (1 - fy) + (from[y1 * W + x0] * (1 - fx) + from[y1 * W + x1] * fx) * fy;
  }
  return out;
}

test('no perspective and no straighten is the identity mapping', () => {
  const map = framingMap(W, H, 0, undefined);
  assert.equal(map.coverage, 1);
  const p = map.source(10.5 - W / 2 + 0.5 - 0.5, 20.5 - H / 2);
  assert.ok(p && Math.abs(p[0] - 10) < 1e-9 && Math.abs(p[1] - 20) < 1e-9, JSON.stringify(p));
});

test('the map matches the plain straighten rotation when there is no perspective', () => {
  // The 2D framing: p = R(-angle) d / coverage with coverage from the rotated rectangle.
  const map = framingMap(W, H, 5, undefined);
  const a = 5 * Math.PI / 180;
  const cov = Math.cos(a) + Math.sin(a) * Math.max(W / H, H / W);
  assert.ok(map.coverage >= 1 && map.coverage <= cov + 1e-6, `coverage ${map.coverage} vs bound ${cov}`);
  const [px, py] = map.source(40, -30)!;
  const dx = 40 / map.coverage, dy = -30 / map.coverage;
  assert.ok(Math.abs(px - (Math.cos(a) * dx + Math.sin(a) * dy + W / 2 - 0.5)) < 1e-9);
  assert.ok(Math.abs(py - (-Math.sin(a) * dx + Math.cos(a) * dy + H / 2 - 0.5)) < 1e-9);
});

test('every corner of the output lands inside the picture, so no blank edge is ever shown', () => {
  for (const [v, h, s] of [[10, 0, 0], [0, -12, 0], [8, 6, 3], [-20, 10, -4]] as const) {
    const map = framingMap(W, H, s, { vertical: v, horizontal: h });
    assert.ok(map.coverage >= 1);
    for (const [dx, dy] of [[-W / 2 + 0.5, -H / 2 + 0.5], [W / 2 - 0.5, -H / 2 + 0.5], [-W / 2 + 0.5, H / 2 - 0.5], [W / 2 - 0.5, H / 2 - 0.5]]) {
      const p = map.source(dx, dy);
      assert.ok(p, 'mapped');
      assert.ok(p[0] >= -0.5 - 1e-6 && p[0] <= W - 0.5 + 1e-6 && p[1] >= -0.5 - 1e-6 && p[1] <= H - 0.5 + 1e-6, `${v},${h},${s}: ${p}`);
    }
  }
});

test('cleanPerspective clamps, rounds and drops zero or unreadable values', () => {
  assert.equal(cleanPerspective(undefined), undefined);
  assert.equal(cleanPerspective({ vertical: 0, horizontal: 0 }), undefined);
  assert.equal(cleanPerspective({ vertical: NaN, horizontal: 'x' }), undefined);
  assert.deepEqual(cleanPerspective({ vertical: 99, horizontal: -3.14159 }), { vertical: MAX_PERSPECTIVE, horizontal: -3.1 });
  assert.equal(hasPerspective({ vertical: 0, horizontal: 0 }), false);
  assert.equal(hasPerspective({ vertical: 0.1, horizontal: 0 }), true);
});

test('tiltFromConvergence inverts the lean the map produces', () => {
  const f = focalPixels(W, H);
  for (const t of [-15, -4, 6, 20]) {
    const r = t * Math.PI / 180;
    const vertical = tiltFromConvergence(-Math.sin(r) / (f * Math.cos(r) ** 2), f, 'vertical');
    const horizontal = tiltFromConvergence(Math.sin(r) / (f * Math.cos(r) ** 2), f, 'horizontal');
    assert.ok(Math.abs(vertical - t) < 0.01 && Math.abs(horizontal - t) < 0.01, `${t}: ${vertical} ${horizontal}`);
  }
});

test('Vertical mode finds converging verticals in a synthetic keystoned photo and corrects them', () => {
  for (const v0 of [-9, 7]) {
    // The photo is the upright scene seen through the opposite tilt; the proposal must bring the verticals parallel.
    const photo = remap(scene(), framingMap(W, H, 0, { vertical: -v0, horizontal: 0 }));
    const analysis = analyseUprightLines(photo, W, H);
    assert.ok((keystone(analysis) ?? 0) >= 3, `the synthetic photo converges (${keystone(analysis)})`);
    const proposal = proposePerspective(analysis, 'vertical');
    assert.equal(proposal.kind, 'perspective');
    if (proposal.kind !== 'perspective') return;
    assert.ok(Math.abs(proposal.perspective.vertical - v0) <= 1.5, `vertical ${proposal.perspective.vertical} for ${v0}`);
    assert.equal(proposal.perspective.horizontal, 0, 'Vertical mode never touches horizontal');
    const fixed = remap(photo, framingMap(W, H, proposal.straighten, proposal.perspective));
    // Measured again, the corrected photo needs (almost) no further correction.
    const again = proposePerspective(analyseUprightLines(fixed, W, H), 'vertical');
    assert.equal(again.kind, 'perspective');
    if (again.kind === 'perspective') assert.ok(Math.abs(again.perspective.vertical) <= 1.5, `still ${again.perspective.vertical} after correcting ${v0}`);
  }
});

test('Full mode also corrects converging horizontals', () => {
  const h0 = 8;
  const photo = remap(scene(), framingMap(W, H, 0, { vertical: 0, horizontal: -h0 }));
  const proposal = proposePerspective(analyseUprightLines(photo, W, H), 'full');
  assert.equal(proposal.kind, 'perspective');
  if (proposal.kind !== 'perspective') return;
  assert.ok(Math.abs(proposal.perspective.horizontal - h0) <= 1.5, `horizontal ${proposal.perspective.horizontal}`);
  const vertical = proposePerspective(analyseUprightLines(photo, W, H), 'vertical');
  assert.equal(vertical.kind === 'perspective' ? vertical.perspective.horizontal : 0, 0);
});

test('a photo that is already upright gets no perspective, and a blank photo gets no proposal', () => {
  const upright = proposePerspective(analyseUprightLines(scene(), W, H), 'full');
  assert.equal(upright.kind, 'perspective');
  if (upright.kind === 'perspective') {
    assert.ok(Math.abs(upright.perspective.vertical) < 0.6 && Math.abs(upright.perspective.horizontal) < 0.6, JSON.stringify(upright));
    assert.ok(Math.abs(upright.straighten) < 0.6);
  }
  const blank = proposePerspective(analyseUprightLines(new Float32Array(W * H).fill(0.5), W, H), 'full');
  assert.deepEqual(blank, { kind: 'unknown', reason: 'no-lines' });
});

test('the 16-bit export samples exactly the shared map, with and without a quarter turn', async () => {
  const { frameRgb16, master16Blocker } = await import('./master16');
  const { nativeRawMasterFraming } = await import('./nativeRawMaster');
  const w = 48, h = 32;
  const data = new Uint16Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; data[i] = x * 1000; data[i + 1] = y * 1500; data[i + 2] = 20000; }
  const perspective = { vertical: 6, horizontal: -4 };
  const base = { ratio: null, turns: 0, straighten: 2, perspective, x: 0.5, y: 0.5 };
  const out = frameRgb16({ width: w, height: h, data }, base);
  assert.equal(out.width, w); assert.equal(out.height, h);
  const map = framingMap(w, h, 2, perspective);
  const [px, py] = map.source(10.5 - w / 2, 7.5 - h / 2)!;
  const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
  const want = Math.round(((x0 * 1000) * (1 - fx) + ((x0 + 1) * 1000) * fx));
  assert.ok(Math.abs(out.data[(7 * w + 10) * 3] - want) <= 1, `${out.data[(7 * w + 10) * 3]} vs ${want}`);
  assert.ok(Math.abs(out.data[(7 * w + 10) * 3 + 1] - Math.round((y0 * 1500) * (1 - fy) + ((y0 + 1) * 1500) * fy)) <= 1);
  // A turn keeps the output the size of the turned crop and stays inside the picture's values.
  const turned = frameRgb16({ width: w, height: h, data }, { ...base, turns: 1 });
  assert.equal(turned.width, h); assert.equal(turned.height, w);
  assert.equal(master16Blocker(undefined, base), null);
  assert.match(master16Blocker(undefined, { ...base, perspective: { vertical: NaN, horizontal: 0 } }) ?? '', /invalid/);
  assert.throws(() => nativeRawMasterFraming({ ...base, straighten: 0 }), /perspective/, 'the native prototype refuses rather than skip a keystone');
});
