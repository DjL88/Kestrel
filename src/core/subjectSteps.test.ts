import test from 'node:test';
import assert from 'node:assert/strict';
import { detailStep, outlineStep, standInMapStep } from './subjectSteps.ts';
import { lumaOf } from './eyeFinder.ts';
import { guidedFilter, resampleMap } from './guidedFilter.ts';
import { SUBJECT_MODEL, assessSubject, detailSizeFor, encodeValues, gridSizeFor, normaliseMap, toGrid } from './subjectModel.ts';
import { standInSubjectMap } from './subjectStandIn.ts';

// The steps moved out of src/providers/subjectDetector.ts (so they can run in a worker) must give exactly what the
// inline code gave. Each `before*` below is that inline code, copied as it was, so any drift shows here.

const SIZE = SUBJECT_MODEL.inputSize;

/** A deterministic synthetic photo: a graded background, a soft bright body with a textured edge, and some noise. */
function photo(width: number, height: number, seed = 7) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  let state = seed;
  const noise = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return (state / 0x7fffffff - 0.5) * 18; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    const d = Math.hypot((x - width * 0.55) / (width * 0.22), (y - height * 0.5) / (height * 0.3)) + 0.08 * Math.sin(x * 0.9) * Math.cos(y * 0.7);
    const on = d < 1;
    rgba[i] = (on ? 225 : 50 + (x / width) * 40) + noise();
    rgba[i + 1] = (on ? 205 : 70 + (y / height) * 30) + noise();
    rgba[i + 2] = (on ? 170 : 95) + noise();
    rgba[i + 3] = 255;
  }
  return rgba;
}

const beforeMap = (rgba: Uint8ClampedArray, size: number) => normaliseMap(standInSubjectMap(rgba, size));

function beforeDetail(map: Float32Array, rgba: Uint8ClampedArray, w: number, h: number) {
  const guide = lumaOf(rgba, w, h);
  const coarse = resampleMap(map, SUBJECT_MODEL.inputSize, w, h);
  const radius = Math.max(2, Math.round(Math.max(w, h) / SUBJECT_MODEL.inputSize * 2));
  const refined = guidedFilter(guide, coarse, w, h, radius, 1e-3) ?? coarse;
  return encodeValues(refined, w, h);
}

test('the stand-in map step is exactly the inline stand-in map, stretched', () => {
  const rgba = photo(SIZE, SIZE);
  const map = standInMapStep(rgba, SIZE);
  assert.deepEqual(map, beforeMap(rgba, SIZE));
  assert.ok(map.some((v) => v > 0.9) && map.some((v) => v < 0.05), 'the synthetic photo has a subject and a background');
});

test('the outline step gives the inline grid and assessment, for each grid shape and coverage limit the detector uses', () => {
  const map = beforeMap(photo(SIZE, SIZE), SIZE);
  for (const aspect of [1600 / 2400, 2400 / 1600, 1]) {
    const { w, h } = gridSizeFor(aspect);
    for (const maxCoverage of [undefined, 0.92, 0.98, 0.1]) {
      assert.deepEqual(outlineStep(map, SIZE, w, h, maxCoverage), { grid: toGrid(map, SIZE, w, h), assessment: assessSubject(map, maxCoverage) });
    }
  }
});

test('the detail step gives the inline refined grid, byte for byte, at the sizes a cut-out is read at', () => {
  const map = beforeMap(photo(SIZE, SIZE, 3), SIZE);
  for (const [pw, ph] of [[2400, 1600], [700, 950], [120, 90], [30, 12]]) {
    const { w, h } = detailSizeFor(pw, ph);
    const rgba = photo(w, h, pw);
    const grid = detailStep(map, SIZE, rgba, w, h);
    assert.deepEqual(grid, beforeDetail(map, rgba, w, h));
    assert.equal(grid.w, w);
    assert.equal(grid.h, h);
  }
});

test('the steps leave their inputs as they were, so the page can hand over or reuse them', () => {
  const rgba = photo(SIZE, SIZE);
  const copy = rgba.slice();
  const map = standInMapStep(rgba, SIZE);
  const mapCopy = map.slice();
  outlineStep(map, SIZE, 128, 192);
  detailStep(map, SIZE, rgba, SIZE, SIZE);
  assert.deepEqual(rgba, copy);
  assert.deepEqual(map, mapCopy);
});
