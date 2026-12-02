import assert from 'node:assert/strict';
import test from 'node:test';
import { editStageRgb16, editStageRgb16Area, type Rgb16Image } from './master16';
import { ownDenoiseRgb16Parallel, runTileTask } from './ownDenoiseImage';
import type { PhotoEdit } from './photoEdits';

/** A noisy 16-bit picture with texture: a gradient, squares of detail and pseudo-random noise. */
function noisy(width: number, height: number, seed = 4242): Rgb16Image {
  const data = new Uint16Array(width * height * 3);
  let s = seed;
  const noise = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5) * 7000;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const base = 8000 + x * 20 + y * 10 + (((x >> 5) + (y >> 5)) % 3) * 3000;
    for (let c = 0; c < 3; c += 1) data[(y * width + x) * 3 + c] = Math.max(0, Math.min(65535, Math.round(base * (1 - 0.15 * c) + noise())));
  }
  return { width, height, data };
}

const cut = (p: Rgb16Image, x: number, y: number, w: number, h: number) => {
  const out = new Uint16Array(w * h * 3);
  for (let r = 0; r < h; r += 1) out.set(p.data.subarray(((y + r) * p.width + x) * 3, ((y + r) * p.width + x + w) * 3), r * w * 3);
  return out;
};

test('the 100% region\'s stage is the whole stage\'s, value for value, inside the region\'s margin (own denoise and noise on)', async () => {
  const full = noisy(1024, 768);
  const before = full.data.slice();
  const recipe: PhotoEdit = { exposure: 1.2, warmth: 0, colour: 0, denoiseOwn: 0.6, denoise: 0.6, denoiseLuminance: 0.4 };
  const lens = { x: 0.5, y: 0.5 };
  const whole = { width: full.width, height: full.height, data: full.data.slice() };
  editStageRgb16(whole, recipe, lens);
  // The region reaches the right and bottom edges, as a view in a photo's corner does; its left and top have 256 px of
  // context (regionDetail.ts REGION_MARGIN_MIN), which is all the staged edit may read.
  const area = { x: 300, y: 200, width: 724, height: 568 };
  const region = await editStageRgb16Area(full, recipe, lens, async () => null, area);
  assert.equal(region.width, area.width);
  assert.equal(region.height, area.height);
  const margin = 256;
  const inner = { x: area.x + margin, y: area.y + margin, w: area.width - margin, h: area.height - margin };
  assert.deepEqual(cut(region, margin, margin, inner.w, inner.h), cut(whole, inner.x, inner.y, inner.w, inner.h));
  assert.deepEqual(full.data, before, 'the full picture it was given is not changed');
});

test('the own denoise for a region runs only the tiles touching it, from the whole frame\'s noise model', async () => {
  const full = noisy(1536, 1024, 7);
  let tiles = 0;
  const runner = async (task: Parameters<typeof runTileTask>[0]) => { tiles += 1; return runTileTask(task); };
  // 3 x 2 tiles of 512; this area touches the middle column's two tiles only.
  const area = { x: 600, y: 100, width: 300, height: 800 };
  const part = await ownDenoiseRgb16Parallel(full, { strength: 0.5, guard: true, runner, concurrency: 2, only: area });
  assert.equal(tiles, 2);
  tiles = 0;
  const all = await ownDenoiseRgb16Parallel(full, { strength: 0.5, guard: true, runner, concurrency: 2 });
  assert.equal(tiles, 6);
  const crop = (data: Uint16Array) => cut({ width: full.width, height: full.height, data }, area.x, area.y, area.width, area.height);
  assert.deepEqual(crop(part.data), crop(all.data), 'the area is denoised exactly as the whole picture is');
  assert.equal(part.strength, all.strength, 'the same guard, read from the whole frame');
});
