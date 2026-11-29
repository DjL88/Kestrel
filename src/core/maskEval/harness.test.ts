import test from 'node:test';
import assert from 'node:assert/strict';
import { allScenes, makeScene, SCENE_NAMES } from './synthScenes';
import { scoreMask, boundaryFScore } from './metrics';
import { hardBoxBaseline, softOvalBaseline } from './baselines';
import { averageByEstimator, runHarness, toMarkdown } from './harness';

const scenes = allScenes(1, 160, 120);

test('scenes are deterministic and carry fractional true alpha', () => {
  for (const name of SCENE_NAMES) {
    const a = makeScene(name, 3, 128, 96), b = makeScene(name, 3, 128, 96), c = makeScene(name, 4, 128, 96);
    assert.deepEqual(a.alpha, b.alpha, name);
    assert.deepEqual(a.rgba, b.rgba, name);
    assert.notDeepEqual(a.alpha, c.alpha, `${name} should depend on the seed`);
    let fractional = 0, solid = 0, empty = 0;
    for (const v of a.alpha) { assert.ok(v >= 0 && v <= 1); if (v > 0.02 && v < 0.98) fractional += 1; else if (v >= 0.98) solid += 1; else empty += 1; }
    assert.ok(fractional > 40, `${name}: needs soft edge pixels (${fractional})`);
    assert.ok(solid > 100 && empty > 1000, `${name}: needs a subject and a background`);
    assert.ok(a.box.w > 0.1 && a.box.h > 0.1 && a.box.x + a.box.w <= 1 + 1e-9 && a.box.y + a.box.h <= 1 + 1e-9, `${name} box`);
  }
});

test('the composite really is alpha over background: solid pixels differ from empty ones', () => {
  const s = makeScene('bright-sky-dark-subject', 1, 128, 96);
  let dark = 0, dn = 0, bright = 0, bn = 0;
  s.alpha.forEach((a, i) => { const l = s.rgba[i * 4 + 1]; if (a > 0.99) { dark += l; dn += 1; } else if (a < 0.01) { bright += l; bn += 1; } });
  assert.ok(bright / bn - dark / dn > 150);
});

test('a perfect matte scores perfectly and a flipped one scores badly', () => {
  const s = scenes[0];
  const perfect = scoreMask(s.alpha, s.alpha, s.width, s.height);
  assert.equal(perfect.sad, 0); assert.equal(perfect.fScore, 1); assert.equal(perfect.leakage, 0); assert.equal(perfect.halo, 0); assert.equal(perfect.coverage, 1);
  const flipped = scoreMask(Float32Array.from(s.alpha, (v) => 1 - v), s.alpha, s.width, s.height);
  assert.ok(flipped.sad > 0.5 && flipped.coverage < 0.5 && flipped.leakage > 0.9);
});

test('metrics see what they should: a slightly dilated matte keeps coverage but gains halo', () => {
  const s = scenes[1];
  const grown = Float32Array.from(s.alpha);
  for (let y = 0; y < s.height; y += 1) for (let x = 0; x < s.width; x += 1) {
    let m = 0;
    for (let k = -3; k <= 3; k += 1) m = Math.max(m, s.alpha[y * s.width + Math.min(s.width - 1, Math.max(0, x + k))]);
    grown[y * s.width + x] = m;
  }
  const sc = scoreMask(grown, s.alpha, s.width, s.height);
  assert.ok(sc.coverage > 0.99 && sc.halo > 0.03 && sc.sad > 0);
});

test('boundary F-score tolerates a one-pixel shift and clearly drops for ten', () => {
  const s = scenes[0], shift = (d: number) => { const o = new Float32Array(s.alpha.length); for (let y = 0; y < s.height; y += 1) for (let x = 0; x < s.width; x += 1) o[y * s.width + x] = s.alpha[y * s.width + Math.min(s.width - 1, Math.max(0, x - d))]; return o; };
  assert.ok(boundaryFScore(shift(1), s.alpha, s.width, s.height) > 0.7);
  assert.ok(boundaryFScore(shift(10), s.alpha, s.width, s.height) < 0.65);
});

test('baselines: a box leaks, the soft oval misses thin structure, and neither is accurate', () => {
  const rows = runHarness({ 'Hard box': hardBoxBaseline, 'Soft oval (#1964)': softOvalBaseline }, scenes);
  const mean = Object.fromEntries(averageByEstimator(rows).map((r) => [r.estimator, r.scores]));
  assert.ok(mean['Hard box'].leakage > 0.05, 'the box leaks into the background');
  assert.ok(mean['Hard box'].coverage > 0.95, 'the box covers the subject');
  assert.ok(mean['Soft oval (#1964)'].coverage < mean['Hard box'].coverage, 'the oval trims some of the subject');
  for (const m of Object.values(mean)) assert.ok(m.fScore < 0.6 && m.bandSad > 0.3, 'a coarse region must never look accurate to the harness');
  assert.match(toMarkdown(rows), /\| mean \| Soft oval/);
});
