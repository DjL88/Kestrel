import assert from 'node:assert/strict';
import test from 'node:test';
import { applyToneRgb16, frameAndEditRgb16, type Rgb16Image } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';
import { KEEP_STAGED, finishOnStage, renderWorking, renderWorkingSplit, staleStage, stageOfThreaded, type OtherStage, type StageCache } from './stagedRender';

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
  // A small exposure move stays inside the same half stop of lift (noiseReduction.ts denoiseLiftEv): the stage is
  // reused, so Exposure costs only the tone finish, and the result is still exact.
  const small: PhotoEdit = { ...second, exposure: 2.05 };
  assert.deepEqual(renderWorking(cache, 'a', p, small).data, expected(p, small));
  assert.equal(cache.get('a')!.picture, kept, 'a small Exposure change keeps the denoised stage');
  // Across a half stop of lift the own denoise's strength rises, so the stage is made again: still exact.
  const third: PhotoEdit = { ...second, exposure: 3.2 };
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

test('the release render stages with the denoise threads (none here: on this thread), value for value the same', async () => {
  const p = picture();
  const recipe: PhotoEdit = { exposure: 3.2, warmth: 0.1, colour: 0, shadows: 0.4, rolloff: 0.5, denoiseOwn: 0.8, denoise: 0.8 };
  const cache: StageCache = new Map();
  let asked = 0;
  const split = await renderWorkingSplit(cache, 'a', p, recipe, async (data, r) => { applyToneRgb16(data, r); }, async () => { asked += 1; return null; });
  assert.deepEqual(split.data, expected(p, recipe));
  assert.equal(asked, 1, 'the own denoise asked for the helper threads');
  // A tone change after it reuses the threaded stage: the threads are not asked again.
  const next: PhotoEdit = { ...recipe, contrast: 0.3 };
  const again = await renderWorkingSplit(cache, 'a', p, next, async (data, r) => { applyToneRgb16(data, r); }, async () => { asked += 1; return null; });
  assert.deepEqual(again.data, expected(p, next));
  assert.equal(asked, 1);
});

test('a slider let go across stage settings: the kept stage is offered for a quick finish, never when it already matches', async () => {
  const p = picture();
  const cache: StageCache = new Map();
  const first: PhotoEdit = { exposure: 0.5, warmth: 0, colour: 0, denoiseOwn: 0.8, denoise: 0.8 };
  renderWorking(cache, 'a', p, first);
  assert.equal(staleStage(cache, 'a', { ...first, contrast: 0.4 }), null, 'same stage settings: the exact render reuses it');
  assert.equal(staleStage(cache, 'b', first), null, 'no kept stage: nothing to offer');
  const lifted: PhotoEdit = { ...first, exposure: 3.2 };
  const stale = staleStage(cache, 'a', lifted);
  assert.ok(stale, 'Exposure across a half stop: the old stage is offered');
  const before = stale.data.slice();
  const quick = await finishOnStage(stale, lifted, async (data, r) => { applyToneRgb16(data, r); });
  assert.equal(quick.width, p.width);
  assert.deepEqual(stale.data, before, 'the kept stage is not changed by a quick finish');
  assert.notDeepEqual(quick.data, expected(p, lifted), 'and the quick finish is not the exact picture (said as Refining)');
});

test('another stage engine (the Rust stage) is asked first; the TypeScript stage is made when it cannot', async () => {
  const p = picture();
  const recipe: PhotoEdit = { exposure: 1, warmth: 0, colour: 0, denoiseOwn: 0.6, denoise: 0.5 };
  const typescript = await stageOfThreaded(new Map(), null, p, recipe, async () => null);
  // It answers: its picture is the stage, as given (here a marked copy, so it can be told apart), with the recipe's key.
  const marked: Rgb16Image = { ...p, data: p.data.map(() => 7) };
  const asked: { lens: { x: number; y: number } }[] = [];
  const other: OtherStage = async (_picture, _recipe, lens) => { asked.push({ lens }); return marked; };
  const cache: StageCache = new Map();
  const made = await stageOfThreaded(cache, 'a', p, recipe, async () => null, other);
  assert.equal(made.picture, marked);
  assert.equal(made.key, typescript.key);
  assert.equal(asked.length, 1);
  assert.equal(cache.get('a')!.picture, marked, 'kept like any stage');
  // Kept: a tone change asks nobody.
  await stageOfThreaded(cache, 'a', p, { ...recipe, shadows: 0.4 }, async () => null, other);
  assert.equal(asked.length, 1);
  // It cannot (null), fails, or answers the wrong size: the TypeScript stage, value for value.
  for (const fails of [async () => null, async () => { throw new Error('no'); }, async () => ({ width: 1, height: 1, data: new Uint16Array(3) })] as OtherStage[]) {
    const stage = await stageOfThreaded(new Map(), null, p, recipe, async () => null, fails);
    assert.deepEqual(stage.picture.data, typescript.picture.data);
  }
  // The picture it is given is never changed.
  assert.deepEqual(p.data, picture().data);
});
