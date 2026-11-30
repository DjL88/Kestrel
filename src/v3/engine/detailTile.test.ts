import assert from 'node:assert/strict';
import test from 'node:test';
import { frameAndEditRgb16, type Rgb16Image } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';
import { cropRgb16, DetailSession, KEEP_TILES, stageFull, tilesFor } from './detailTile';

/** A noisy, textured 16-bit picture (synthetic). */
function picture(width = 300, height = 220): Rgb16Image {
  const data = new Uint16Array(width * height * 3);
  let seed = 99;
  const noise = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5) * 5000;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const base = 8000 + x * 120 + y * 40 + (((x >> 3) + (y >> 3)) % 2) * 6000;
    for (let c = 0; c < 3; c += 1) data[(y * width + x) * 3 + c] = Math.max(0, Math.min(65535, Math.round(base * (1 - 0.12 * c) + noise())));
  }
  return { width, height, data };
}

const whole = (p: Rgb16Image, recipe: PhotoEdit) => frameAndEditRgb16({ ...p, data: p.data.slice() }, 0, recipe, undefined);

test('tiles cover the view on a fixed grid, clipped at the edges', () => {
  assert.deepEqual(tilesFor(1000, 700, { x: 600, y: 10, width: 300, height: 600 }), [
    { x: 512, y: 0, width: 488, height: 512 },
    { x: 512, y: 512, width: 488, height: 188 },
  ]);
});

for (const [name, recipe] of [
  ['tone and colour', { exposure: 0.6, warmth: 0.3, colour: 0.1, contrast: 0.3, shadows: 0.4, highlights: -0.4, rolloff: 0.4 }],
  ['tone with sharpen, texture and clarity', { exposure: 0.3, warmth: 0, colour: 0, sharpen: 0.7, texture: 0.4, clarity: 0.5 }],
  ['denoise in the stage', { exposure: 1, warmth: 0, colour: 0, denoiseOwn: 0.8, denoise: 0.6, sharpen: 0.3 }],
  ['a vignette (whole-frame finish)', { exposure: 0.2, warmth: 0, colour: 0, vignette: { amount: -0.5, midpoint: 0.5, roundness: 0, feather: 0.5 } }],
] as [string, PhotoEdit][]) {
  test(`a tile equals the same crop of the full render: ${name}`, async () => {
    const p = picture();
    const full = whole(p, recipe);
    const staged: Rgb16Image = { ...p, data: p.data.slice() };
    const session = new DetailSession('a', staged, await stageFull(staged, recipe));
    const rects = [{ x: 0, y: 0, width: 128, height: 128 }, { x: 128, y: 64, width: 128, height: 128 }, { x: 256, y: 192, width: 44, height: 28 }];
    const tiles = session.tiles(recipe, rects);
    assert.ok(tiles);
    for (const tile of tiles) assert.deepEqual(tile.picture.data, cropRgb16(full, tile.rect).data, `tile at ${tile.rect.x},${tile.rect.y}`);
  });
}

test('tiles are cached; a changed stage asks for a new develop', async () => {
  const p = picture();
  const recipe: PhotoEdit = { exposure: 0.4, warmth: 0, colour: 0 };
  const session = new DetailSession('a', p, await stageFull(p, recipe));
  session.tiles(recipe, [{ x: 0, y: 0, width: 64, height: 64 }]);
  session.tiles(recipe, [{ x: 0, y: 0, width: 64, height: 64 }]);
  assert.equal(session.finishes, 1, 'the second ask came from the cache');
  for (let i = 0; i < KEEP_TILES + 4; i += 1) session.tiles(recipe, [{ x: i, y: 0, width: 8, height: 8 }]);
  assert.equal(session.tiles({ ...recipe, denoiseOwn: 1 }, [{ x: 0, y: 0, width: 8, height: 8 }]), null);
});
