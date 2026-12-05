import assert from 'node:assert/strict';
import test from 'node:test';
import { frameAndEditRgb16, type Rgb16Image } from '../../core/master16';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { ditherRgb16ToRgba8, downscaleRgb16InLight } from '../../core/rgb16Output';
import { fixturePicture, PARITY_EDITS } from '../../providers/gpu/selfTest';
import { cropRgb16, DetailSession, shrinkRegion, stageFull } from './detailTile';

/**
 * "Follow the pixels": the same picture and the same fixed recipe, seen four ways, compared in 8-bit screen levels
 * (after the screen's dither, per channel): the whole-image develop (the export's maths), the 100% viewport tiles, the
 * zoomed-out step tiles and the Fit preview. The input is the developed 16-bit picture (the RAW decode is upstream
 * of all four and identical for them), here the synthetic fixture the GPU parity spec also uses.
 *
 * (a) 100% tiles must equal the matching crop of the whole develop exactly: 0 levels, 16-bit identical.
 * (b) CPU against GPU finishing needs a WebGPU adapter. Node has none, so it is NOT RUN here, with the reason printed;
 *     it runs on a real device in tests/v3-dev-gpu-finish.spec.ts (same fixtures: `PARITY_EDITS`).
 * (c) Step tiles and the Fit preview finish a shrunk copy, not the full-size picture: the same view, but scale-dependent
 *     steps (sharpen radii, grain size, dehaze's dark channel) cannot give identical samples. Their gap to
 *     "whole develop, then shrink" is held to the tolerances below, which are the measured values with headroom.
 */

/** Mean and 99th-percentile absolute difference, per channel, in 8-bit levels. */
export interface LevelDelta { mean: [number, number, number]; p99: [number, number, number]; max: number }
export function levelDelta(a: Uint8ClampedArray, b: Uint8ClampedArray): LevelDelta {
  assert.equal(a.length, b.length);
  const mean: number[] = [], p99: number[] = [];
  let max = 0;
  for (let c = 0; c < 3; c += 1) {
    const d: number[] = [];
    for (let i = c; i < a.length; i += 4) d.push(Math.abs(a[i] - b[i]));
    d.sort((x, y) => x - y);
    mean.push(d.reduce((s, v) => s + v, 0) / d.length);
    p99.push(d[Math.min(d.length - 1, Math.floor(d.length * 0.99))]);
    max = Math.max(max, d[d.length - 1]);
  }
  return { mean: mean as LevelDelta['mean'], p99: p99 as LevelDelta['p99'], max };
}

const recipe = (edit: Partial<PhotoEdit>): PhotoEdit => ({ ...DEFAULT_EDIT, ...edit });
const wholeDevelop = (p: Rgb16Image, r: PhotoEdit) => frameAndEditRgb16({ ...p, data: p.data.slice() }, 0, r, undefined);
const PICTURE = fixturePicture(1100, 760, 5);
/** Viewport rectangles off the 512 grid, in a corner and across the picture's far edges, as a panned 100% view is. */
const VIEWPORTS = [
  { x: 0, y: 0, width: 200, height: 150 },
  { x: 137, y: 91, width: 230, height: 140 },
  { x: 300, y: 250, width: 640, height: 400 },
  { x: PICTURE.width - 77, y: PICTURE.height - 61, width: 77, height: 61 },
];

// (a) ---------------------------------------------------------------------------------------------------------------

for (const { name, edit } of PARITY_EDITS) {
  test(`(a) 100% viewport tiles equal the whole develop's crop, 0 levels: ${name}`, async () => {
    const r = recipe(edit);
    const whole = wholeDevelop(PICTURE, r);
    const staged = { ...PICTURE, data: PICTURE.data.slice() };
    const session = new DetailSession('parity', staged, await stageFull(staged, r));
    const tiles = session.tiles(r, VIEWPORTS);
    assert.ok(tiles && tiles !== 'outside');
    for (const tile of tiles) {
      const want = cropRgb16(whole, tile.rect);
      assert.deepEqual(tile.picture.data, want.data, `16-bit samples at ${tile.rect.x},${tile.rect.y}`);
      // The screen copy: the tile is dithered at its own place in the picture, so it equals the whole's dithered crop.
      const shown = ditherRgb16ToRgba8(tile.picture, tile.rect.x, tile.rect.y);
      const reference = cropRgb8(ditherRgb16ToRgba8(whole), whole.width, tile.rect);
      const d = levelDelta(shown, reference);
      assert.deepEqual([d.mean, d.p99, d.max], [[0, 0, 0], [0, 0, 0], 0]);
    }
  });
}

test('(a) a region session (the V3 100% view\'s region develop) equals the whole develop\'s crop, 0 levels', async () => {
  const r = recipe({ exposure: 0.4, contrast: 0.3, sharpen: 0.8, texture: 0.5, clarity: 0.4, denoise: 0.5, denoiseLuminance: 0.3 });
  const whole = wholeDevelop(PICTURE, r);
  const held = { x: 120, y: 60, width: 760, height: 560 };
  const staged = cropRgb16(PICTURE, held);
  // The colour and luminance noise reduction run on the region alone; its margin makes that equal the whole's.
  const key = await stageFull(staged, r, async () => null, { x: held.x, y: held.y, fullWidth: PICTURE.width, fullHeight: PICTURE.height });
  const session = new DetailSession('parity-region', staged, key, { x: held.x, y: held.y, fullWidth: PICTURE.width, fullHeight: PICTURE.height });
  const tile = { x: 380, y: 280, width: 200, height: 160 };
  const tiles = session.tiles(r, [tile]);
  assert.ok(tiles && tiles !== 'outside');
  assert.deepEqual(tiles[0].picture.data, cropRgb16(whole, tile).data);
});

// (b) ---------------------------------------------------------------------------------------------------------------

test('(b) CPU against GPU finishing: NOT RUN in Node (no WebGPU adapter); runs in tests/v3-dev-gpu-finish.spec.ts', (t) => {
  const adapter = typeof navigator !== 'undefined' && 'gpu' in navigator;
  if (!adapter) { t.skip('NOT RUN: this runtime has no navigator.gpu; the Chromium spec measures the GPU against finishStageRgb16'); return; }
  t.skip('NOT RUN: GPU finishing is measured in the browser spec, not in Node');
});

// (c) ---------------------------------------------------------------------------------------------------------------

/** Mean and p99 limits in 8-bit levels, per channel: measured on this fixture with headroom (see the printed rows). */
const TONE_ONLY = { mean: 0.3, p99: 2 };
const SCALE_DEPENDENT = { mean: 4.5, p99: 16 };
const CASES: { name: string; edit: PhotoEdit; limit: { mean: number; p99: number } }[] = PARITY_EDITS.map(({ name, edit }) => ({
  name, edit,
  limit: /detail|grain|dehaze|haze|deblur|everything|vignette/.test(name) ? SCALE_DEPENDENT : TONE_ONLY,
}));

for (const step of [2, 4]) {
  for (const { name, edit, limit } of CASES) {
    test(`(c) step ${step} tile and Fit preview vs the whole develop shrunk by ${step}, within ${limit.mean}/${limit.p99} levels: ${name}`, async () => {
      const r = recipe(edit);
      const whole = wholeDevelop(PICTURE, r);
      const reference = shrinkRegion(whole, { x: 0, y: 0, width: whole.width, height: whole.height }, step);
      const staged = { ...PICTURE, data: PICTURE.data.slice() };
      const session = new DetailSession('parity-step', staged, await stageFull(staged, r));
      const tiles = session.tiles(r, [{ x: 0, y: 0, width: PICTURE.width, height: PICTURE.height }], step);
      assert.ok(tiles && tiles !== 'outside');
      const small = downscaleRgb16InLight(PICTURE, reference.width, reference.height);
      const fit = wholeDevelop(small, r);
      const want = ditherRgb16ToRgba8(reference);
      const rows = { 'step tile': levelDelta(ditherRgb16ToRgba8(tiles[0].picture), want), 'fit preview': levelDelta(ditherRgb16ToRgba8(fit), want) };
      for (const [kind, d] of Object.entries(rows)) {
        console.log(`# measured step ${step} ${name} | ${kind}: mean ${d.mean.map((v) => v.toFixed(2)).join('/')} p99 ${d.p99.join('/')} max ${d.max} (8-bit levels, R/G/B)`);
        for (let c = 0; c < 3; c += 1) {
          assert.ok(d.mean[c] <= limit.mean, `${kind} mean channel ${c}: ${d.mean[c]}`);
          assert.ok(d.p99[c] <= limit.p99, `${kind} p99 channel ${c}: ${d.p99[c]}`);
        }
      }
    });
  }
}

function cropRgb8(rgba: Uint8ClampedArray, width: number, rect: { x: number; y: number; width: number; height: number }): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row += 1) out.set(rgba.subarray(((rect.y + row) * width + rect.x) * 4, ((rect.y + row) * width + rect.x + rect.width) * 4), row * rect.width * 4);
  return out;
}
