import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findSubjectClassical, CLASSICAL_GRID_EDGE, type SubjectFound } from './classicalSubject';
import { createSubjectMask, validMasks } from './maskTypes';
import { allScenes } from './maskEval/synthScenes';
import { makeSubjectScenes, iou, type EvalScene } from '../../scripts/v3/subject-eval';

// Synthetic scenes only (generated in code, no photos). 512 × 342 keeps the suite quick; the eval script runs 1024.
const scenes = makeSubjectScenes(512, 342);
const scene = (name: string): EvalScene => {
  const found = scenes.find((s) => s.name === name);
  if (!found) throw new Error(`no scene ${name}`);
  return found;
};
const run = (s: EvalScene, focusBox: EvalScene['focusBox'] = s.focusBox): SubjectFound | null =>
  findSubjectClassical({ rgba: s.rgba, width: s.width, height: s.height, focusBox: focusBox ?? null });

function expectFound(name: string, minIou: number): SubjectFound {
  const s = scene(name);
  const found = run(s);
  assert.ok(found, `${name}: a subject is found`);
  const score = iou(found.weights, s.alpha);
  assert.ok(score >= minIou, `${name}: IoU ${score.toFixed(3)} >= ${minIou}`);
  assert.notEqual(found.confidence, 'low', `${name}: not refused`);
  return found;
}

/** Mean weight over the pixels where `inside` holds. */
function meanWhere(weights: Float32Array, inside: (i: number) => boolean): number {
  let sum = 0, n = 0;
  for (let i = 0; i < weights.length; i += 1) if (inside(i)) { sum += weights[i]; n += 1; }
  return n ? sum / n : 0;
}

test('a sharp textured disc on a blurred, noisy background is found closely', () => {
  const found = expectFound('sharp-disc-on-bokeh', 0.9);
  assert.ok(found.method === 'sharp-region' || found.method === 'focus-and-separation');
});

test('a dark bird against a smooth gradient sky is found though the sky has no texture at all', () => {
  const found = expectFound('bird-against-sky', 0.9);
  assert.equal(found.method, 'focus-and-separation');
});

test('a light aircraft against blue sky keeps its thin wings and does not smear into the sky', () => {
  expectFound('aircraft-against-sky', 0.9);
});

test('two separate subjects are both kept', () => {
  const s = scene('two-subjects');
  const found = expectFound('two-subjects', 0.9);
  const left = meanWhere(found.weights, (i) => s.alpha[i] > 0.5 && i % s.width < s.width / 2);
  const right = meanWhere(found.weights, (i) => s.alpha[i] > 0.5 && i % s.width >= s.width / 2);
  assert.ok(left > 0.85 && right > 0.85, `both covered (${left.toFixed(2)}, ${right.toFixed(2)})`);
});

test('an empty smooth frame gives nothing (or at most a low-confidence result)', () => {
  const found = run(scene('empty-smooth-frame'));
  assert.ok(found === null || found.confidence === 'low');
});

test('a frame that is detailed all over has no subject to offer', () => {
  const found = run(scene('all-over-texture'));
  assert.ok(found === null || found.confidence === 'low');
});

test('heavy high-ISO grain does not count as detail', () => {
  expectFound('noisy-high-iso', 0.85);
});

test('a subject cut by the frame edge is still found', () => {
  const found = expectFound('subject-at-edge', 0.9);
  assert.ok(found.box.x + found.box.w > 0.99, 'the box reaches the right edge');
});

test('a subject the same colour as its background is found by sharpness alone', () => {
  const found = expectFound('same-colour-sharp-on-soft', 0.85);
  assert.equal(found.method, 'sharp-region');
});

test('a sharp branch running to the frame edge is left out of the bird', () => {
  const s = scene('bird-on-sharp-branch');
  const found = expectFound('bird-on-sharp-branch', 0.9);
  const outside = meanWhere(found.weights, (i) => s.alpha[i] < 0.02);
  assert.ok(outside < 0.01, `background (branch included) mostly excluded: ${outside.toFixed(4)}`);
});

test('bright out-of-focus highlights are not taken for subjects', () => {
  expectFound('bokeh-highlights', 0.9);
});

test('a small bird (under 1% of the frame) is found; a tiny one (under 0.3%) is refused', () => {
  expectFound('small-bird-in-sky', 0.7);
  assert.equal(run(scene('tiny-bird-in-sky')), null);
});

test('high confidence only when focus, separation and the AF box agree', () => {
  const s = scene('off-centre-with-af-box');
  const withBox = run(s);
  assert.ok(withBox);
  assert.equal(withBox.confidence, 'high');
  assert.equal(withBox.method, 'focus-and-separation');
  assert.ok(iou(withBox.weights, s.alpha) > 0.9);
  const noBox = run(s, null);
  assert.ok(noBox);
  assert.notEqual(noBox.confidence, 'high', 'no AF box: never high');
  const wrongBox = run(s, { x: 0.05, y: 0.7, w: 0.1, h: 0.15 });
  assert.ok(wrongBox === null || wrongBox.confidence !== 'high', 'an AF box elsewhere: never high');
  // Even with an empty-sky AF box the finder never invents a subject there.
  const empty = run(scene('empty-smooth-frame'), { x: 0.45, y: 0.45, w: 0.1, h: 0.1 });
  assert.ok(empty === null || empty.confidence === 'low');
});

test('the result is a valid SubjectGrid for createSubjectMask, with weights, box and coverage that agree', () => {
  const s = scene('bird-against-sky');
  const found = run(s);
  assert.ok(found);
  const { grid, weights, box, coverage } = found;
  assert.equal(Math.max(grid.w, grid.h), Math.min(CLASSICAL_GRID_EDGE, Math.max(s.width, s.height)));
  assert.ok(grid.w >= 8 && grid.h >= 8 && grid.w <= 512 && grid.h <= 512);
  assert.ok(Math.abs(grid.w / grid.h - s.width / s.height) < 0.02, 'grid keeps the aspect');
  assert.equal(grid.data.length, 4 * Math.ceil((grid.w * grid.h) / 3));
  assert.ok(validMasks([createSubjectMask('subject-1', grid, 'framing', found.confidence)]), 'maskTypes accepts it');
  assert.equal(weights.length, s.width * s.height);
  let sum = 0;
  for (const v of weights) { assert.ok(v >= 0 && v <= 1); sum += v; }
  assert.ok(Math.abs(sum / weights.length - coverage) < 1e-6);
  for (const v of [box.x, box.y, box.w, box.h, box.x + box.w, box.y + box.h]) assert.ok(v >= 0 && v <= 1);
  // The grid and the full-size weights describe the same area.
  const bytes = Buffer.from(grid.data, 'base64');
  let gridMean = 0;
  for (const b of bytes) gridMean += b / 255;
  gridMean /= bytes.length;
  assert.ok(Math.abs(gridMean - coverage) < 0.003, `grid mean ${gridMean.toFixed(4)} vs coverage ${coverage.toFixed(4)}`);
});

test('the same picture always gives the same mask', () => {
  const s = scene('noisy-high-iso');
  assert.equal(run(s)?.grid.data, run(s)?.grid.data);
});

test('bad input gives null rather than throwing', () => {
  assert.equal(findSubjectClassical({ rgba: new Uint8ClampedArray(10), width: 64, height: 64 }), null);
  assert.equal(findSubjectClassical({ rgba: new Uint8ClampedArray(8 * 8 * 4), width: 8, height: 8 }), null);
  assert.equal(findSubjectClassical({ rgba: new Uint8ClampedArray(0), width: 0, height: 0 }), null);
  const s = scene('sharp-disc-on-bokeh');
  for (const focusBox of [{ x: NaN, y: 0, w: 1, h: 1 }, { x: 0.5, y: 0.5, w: -1, h: 0.1 }, { x: 2, y: 2, w: 0.1, h: 0.1 }]) {
    assert.ok(findSubjectClassical({ rgba: s.rgba, width: s.width, height: s.height, focusBox }), 'a nonsense AF box is ignored');
  }
});

test('the maskEval synthetic scenes (small, 192 × 144) are found too', (t) => {
  const rows = allScenes().map((s) => {
    const found = findSubjectClassical({ rgba: s.rgba, width: s.width, height: s.height });
    return { name: s.name, iou: found ? iou(found.weights, s.alpha) : 0 };
  });
  const mean = rows.reduce((sum, r) => sum + r.iou, 0) / rows.length;
  t.diagnostic(rows.map((r) => `${r.name} ${r.iou.toFixed(3)}`).join(', ') + ` | mean ${mean.toFixed(3)}`);
  assert.ok(mean >= 0.8, `mean IoU ${mean.toFixed(3)}`);
  assert.ok(rows.every((r) => r.iou >= 0.6), 'no scene fails outright');
});

test('runs at 1024 × 683 in well under a second', (t) => {
  const [s] = makeSubjectScenes(1024, 683, 1, ['bird-against-sky']);
  findSubjectClassical({ rgba: s.rgba, width: s.width, height: s.height }); // warm up
  const start = performance.now();
  const found = findSubjectClassical({ rgba: s.rgba, width: s.width, height: s.height });
  const ms = performance.now() - start;
  t.diagnostic(`1024 × 683: ${ms.toFixed(0)} ms, IoU ${found ? iou(found.weights, s.alpha).toFixed(3) : 'null'}`);
  assert.ok(found);
  // Target ~150 ms on a laptop; the bound is loose so a busy CI runner does not fail it.
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});

test('no learned model: the finder imports only the mask types and the guided filter', () => {
  const source = readFileSync(new URL('./classicalSubject.ts', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^import[^;]*from\s+'([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./guidedFilter', './maskTypes']);
  assert.ok(!/onnx|\/models\/|fetch\(/i.test(source));
});

test('a sharp region covering much of the frame is a landscape, not a subject: low confidence', async () => {
  const { notALandscape, LANDSCAPE_COVERAGE } = await import('./classicalSubject');
  assert.equal(notALandscape('sharp-region', 0.6, 'medium'), 'low');
  assert.equal(notALandscape('sharp-region', LANDSCAPE_COVERAGE + 0.01, 'high'), 'low');
  // A sharp region of subject size, or a subject found from colour separation too, keeps its confidence.
  assert.equal(notALandscape('sharp-region', 0.2, 'medium'), 'medium');
  assert.equal(notALandscape('focus-and-separation', 0.6, 'medium'), 'medium');
  assert.equal(notALandscape('focus-box', 0.6, 'high'), 'high');
});

test('the camera focus box decides between two sharp blobs: the one it covers is the subject', () => {
  const W = 256, H = 192;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const blob = (x: number, y: number, cx: number, cy: number, r: number) => (x - cx) ** 2 + (y - cy) ** 2 < r * r;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = (y * W + x) * 4;
    const check = ((x >> 1) + (y >> 1)) % 2 === 0;
    let rgb = [90, 120, 150];
    if (blob(x, y, 70, 100, 22)) rgb = check ? [230, 120, 30] : [160, 70, 20];
    else if (blob(x, y, 180, 90, 40)) rgb = check ? [40, 180, 60] : [20, 110, 40];
    rgba.set([...rgb, 255], i);
  }
  const found = findSubjectClassical({ rgba, width: W, height: H, focusBox: { x: 70 / W - 0.08, y: 100 / H - 0.1, w: 0.16, h: 0.2 } });
  assert.ok(found, 'something is found');
  const at = (x: number, y: number) => found.weights[y * W + x];
  assert.ok(at(70, 100) > 0.5, 'the blob under the focus box is in');
  assert.ok(at(180, 90) < 0.5, 'the larger blob elsewhere is not');
});
