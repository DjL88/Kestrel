import assert from 'node:assert/strict';
import test from 'node:test';
import { frameAndEditRgb16, type Rgb16Image } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';
import { KEEP_STAGED, renderWorking, type StageCache } from './stagedRender';

/** A small noisy 16-bit picture: a gradient with a textured square and pseudo-random noise. */
function picture(): Rgb16Image {
  const width = 96, height = 64, data = new Uint16Array(width * height * 3);
  let seed = 12345;
  const noise = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5) * 6000;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const base = 9000 + x * 300 + ((x > 30 && x < 60 && y > 20 && y < 44) ? ((x + y) % 4) * 4000 : 0);
    for (let c = 0; c < 3; c += 1) data[(y * width + x) * 3 + c] = Math.max(0, Math.min(65535, Math.round(base * (1 - 0.1 * c) + noise())));
  }
  return { width, height, data };
}
const expected = (p: Rgb16Image, recipe: PhotoEdit) => frameAndEditRgb16({ ...p, data: p.data.slice() }, 0, recipe, undefined).data;

test('a staged render equals the full export maths value for value, first time and when the kept stage is reused', () => {
  const p = picture();
  const cache: StageCache = new Map();
  const first: PhotoEdit = { exposure: 2, warmth: 0.2, colour: 0, shadows: 0.5, rolloff: 0.5, denoiseOwn: 0.8, denoise: 0.8 };
  assert.deepEqual(renderWorking(cache, 'a', p, first).data, expected(p, first));
  const kept = cache.get('a')!.picture;
  // A tone slider moves: the stage is reused (same object) and the result is still exact.
  const second: PhotoEdit = { ...first, shadows: 0.9, warmth: -0.3, highlights: -0.5 };
  assert.deepEqual(renderWorking(cache, 'a', p, second).data, expected(p, second));
  assert.equal(cache.get('a')!.picture, kept, 'the denoised stage was kept, not made again');
  // An exposure move changes the own denoise's strength (it rises with the lift), so the stage is made again: still exact.
  const third: PhotoEdit = { ...second, exposure: 2.05 };
  assert.deepEqual(renderWorking(cache, 'a', p, third).data, expected(p, third));
  assert.notEqual(cache.get('a')!.picture, kept);
  const keptThird = cache.get('a')!.picture;
  assert.deepEqual(renderWorking(cache, 'a', p, { ...third, vibrance: 0.1 }).data, expected(p, { ...third, vibrance: 0.1 }));
  assert.equal(cache.get('a')!.picture, keptThird);
  // The noise slider moves: a new stage is made, and the result is exact.
  const fourth: PhotoEdit = { ...third, denoiseOwn: 1.6 };
  assert.deepEqual(renderWorking(cache, 'a', p, fourth).data, expected(p, fourth));
  assert.notEqual(cache.get('a')!.picture, keptThird);
  // The source picture is never changed.
  assert.deepEqual(p.data, picture().data);
});

test('the stage cache keeps only the most recent photos, and a null id keeps nothing', () => {
  const p = picture();
  const cache: StageCache = new Map();
  const recipe: PhotoEdit = { exposure: 1, warmth: 0, colour: 0, denoise: 0.5 };
  for (const id of ['a', 'b', 'c']) renderWorking(cache, id, p, recipe);
  assert.equal(cache.size, KEEP_STAGED);
  assert.deepEqual([...cache.keys()], ['b', 'c']);
  renderWorking(cache, null, p, recipe);
  assert.deepEqual([...cache.keys()], ['b', 'c']);
});
