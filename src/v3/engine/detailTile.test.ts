import assert from 'node:assert/strict';
import test from 'node:test';
import { finishStageRgb16, frameAndEditRgb16, type Rgb16Image } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';
import { cropRgb16, DetailSession, KEEP_TILES, shrinkRegion, stageFull, tilesFor } from './detailTile';
import { areaSafe, regionFor, regionSafe } from './regionDetail';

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
    assert.ok(tiles && tiles !== 'outside');
    for (const tile of tiles) assert.deepEqual(tile.picture.data, cropRgb16(full, tile.rect).data, `tile at ${tile.rect.x},${tile.rect.y}`);
  });
}

test('regional capture sharpening and deblur match the full render tile for tile', async () => {
  const p = picture(560, 430);
  // The generic profile is calibrated on a large image. Use 8,256 as the actual frame's long edge for
  // both the reference and the regional path, so the stronger capture and deblur kernels both run.
  const edge = 8256;
  const recipe: PhotoEdit = {
    exposure: 0.3, warmth: 0, colour: 0, captureSharpen: { amount: 0.9, profile: 'nikon-z8' },
    deblur: 1, texture: 0.7, clarity: 0.5, sharpen: 0.8,
  };
  const staged = { ...p, data: p.data.slice() };
  const key = await stageFull(staged, recipe);
  const reference = { ...staged, data: staged.data.slice() };
  finishStageRgb16(reference, recipe, edge);

  const region = { x: 140, y: 80, width: 420, height: 350 };
  const part = new DetailSession('a', cropRgb16(staged, region), key, { x: region.x, y: region.y, fullWidth: edge, fullHeight: p.height });
  const interior = { x: 310, y: 238, width: 72, height: 60 };
  const edgeTile = { x: 330, y: 375, width: 80, height: 55 };
  const tiles = part.tiles(recipe, [interior, edgeTile]);
  assert.ok(tiles && tiles !== 'outside');
  for (const tile of tiles) assert.deepEqual(tile.picture.data, cropRgb16(reference, tile.rect).data);
  assert.equal(part.finishes, 2, 'each visible tile was finished independently');
});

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

// ---- Detail between Fit and 100%: tiles at a step (canvasView.ts detailStep) ----------------------------------------

test('shrinkRegion averages each step × step block, clipping the last ones at the picture edge', () => {
  const p: Rgb16Image = { width: 5, height: 3, data: new Uint16Array(5 * 3 * 3) };
  for (let i = 0; i < 15; i += 1) p.data.fill(i * 100, i * 3, i * 3 + 3);
  const s = shrinkRegion(p, { x: 0, y: 0, width: 5, height: 3 }, 2);
  assert.equal(s.width, 3);
  assert.equal(s.height, 2);
  assert.equal(s.data[0], Math.round((0 + 100 + 500 + 600) / 4), 'a whole 2 × 2 block');
  assert.equal(s.data[2 * 3], Math.round((400 + 900) / 2), 'the last column is one pixel wide');
  assert.equal(s.data[(1 * 3 + 2) * 3], 1400, 'the corner block is one pixel');
  assert.deepEqual(shrinkRegion(p, { x: 1, y: 1, width: 2, height: 1 }, 1), cropRgb16(p, { x: 1, y: 1, width: 2, height: 1 }), 'step 1 is a plain crop');
});

for (const [name, recipe] of [
  ['tone with sharpen, texture and clarity', { exposure: 0.3, warmth: 0, colour: 0, sharpen: 0.7, texture: 0.4, clarity: 0.5 }],
  ['denoise in the stage', { exposure: 1, warmth: 0, colour: 0, denoiseOwn: 0.8, denoise: 0.6, sharpen: 0.3 }],
  ['a vignette (whole-frame finish)', { exposure: 0.2, warmth: 0, colour: 0, vignette: { amount: -0.5, midpoint: 0.5, roundness: 0, feather: 0.5 } }],
] as [string, PhotoEdit][]) {
  for (const step of [2, 4]) {
    test(`a tile at step ${step} is the same crop of the stage shrunk by ${step} and finished at that size: ${name}`, async () => {
      const p = picture(600, 440);
      const staged: Rgb16Image = { ...p, data: p.data.slice() };
      const session = new DetailSession('a', staged, await stageFull(staged, recipe));
      // The reference: the whole stage shrunk by the step (as the working copy is shrunk), then finished whole.
      const small = shrinkRegion(staged, { x: 0, y: 0, width: staged.width, height: staged.height }, step);
      finishStageRgb16(small, recipe);
      const edge = 128 * step;
      const rects = [{ x: 0, y: 0 }, { x: edge, y: edge }, { x: 2 * edge, y: 0 }]
        .map(({ x, y }) => ({ x, y, width: Math.min(edge, 600 - x), height: Math.min(edge, 440 - y) }))
        .filter((r) => r.width > 0 && r.height > 0);
      const tiles = session.tiles(recipe, rects, step);
      assert.ok(tiles && tiles !== 'outside');
      assert.equal(tiles.length, rects.length);
      tiles.forEach((tile, i) => {
        assert.deepEqual(tile.rect, rects[i], 'the rect stays in full-size pixels');
        const want = cropRgb16(small, {
          x: tile.rect.x / step, y: tile.rect.y / step,
          width: Math.min(Math.ceil(tile.rect.width / step), small.width - tile.rect.x / step),
          height: Math.min(Math.ceil(tile.rect.height / step), small.height - tile.rect.y / step),
        });
        assert.equal(tile.picture.width, want.width);
        assert.equal(tile.picture.height, want.height);
        let worst = 0;
        for (let j = 0; j < want.data.length; j += 1) worst = Math.max(worst, Math.abs(want.data[j] - tile.picture.data[j]));
        assert.equal(worst, 0, `tile at ${tile.rect.x},${tile.rect.y} differs by ${worst}`);
      });
    });
  }
}

test('a tile asked for off the step grid is moved onto it; steps are cached apart', async () => {
  const recipe: PhotoEdit = { exposure: 0.3, warmth: 0, colour: 0, sharpen: 0.4 };
  const p = picture(600, 440);
  const staged: Rgb16Image = { ...p, data: p.data.slice() };
  const session = new DetailSession('a', staged, await stageFull(staged, recipe));
  const asked = session.tiles(recipe, [{ x: 129, y: 3, width: 127, height: 125 }], 2);
  assert.ok(asked && asked !== 'outside');
  const [moved] = asked;
  assert.deepEqual(moved.rect, { x: 128, y: 2, width: 128, height: 126 });
  const before = session.finishes;
  session.tiles(recipe, [{ x: 128, y: 2, width: 128, height: 126 }], 2);
  assert.equal(session.finishes, before, 'the same tile at the same step comes from the cache');
  const again = session.tiles(recipe, [{ x: 128, y: 2, width: 128, height: 126 }], 1);
  assert.ok(again && again !== 'outside');
  const [full] = again;
  assert.equal(session.finishes, before + 1, 'another step is made, not served from the step-2 cache');
  assert.equal(full.picture.width, 128);
});
for (const [name, recipe] of [
  ['tone and detail', { exposure: 0.4, warmth: 0.2, colour: 0.1, contrast: 0.2, sharpen: 0.6, texture: 0.3, clarity: 0.4 }],
  ['a lens edit (geometry in the whole frame\'s coordinates)', { exposure: 0.1, warmth: 0, colour: 0, lens: { distortion: 0.3, vignetting: 0.4 } }],
] as [string, PhotoEdit][]) {
  test(`a region session's tiles equal the whole render's: ${name}`, async () => {
    const p = picture(420, 300);
    const full = whole(p, recipe);
    // The region develop gives only this part of the full-size picture (with room around the tiles asked for).
    const region = { x: 90, y: 60, width: 260, height: 200 };
    const part = cropRgb16(p, region);
    const at = { x: region.x, y: region.y, fullWidth: p.width, fullHeight: p.height };
    const session = new DetailSession('a', part, await stageFull(part, recipe, undefined, at), at);
    assert.deepEqual([session.width, session.height], [420, 300], 'the session speaks in the full picture\'s pixels');
    assert.deepEqual(session.holds, region);
    const rects = [{ x: 150, y: 110, width: 64, height: 48 }, { x: 214, y: 110, width: 40, height: 48 }];
    const tiles = session.tiles(recipe, rects);
    assert.ok(tiles && tiles !== 'outside');
    for (const tile of tiles) {
      const want = cropRgb16(full, tile.rect).data;
      let worst = 0;
      for (let i = 0; i < want.length; i += 1) worst = Math.max(worst, Math.abs(tile.picture.data[i] - want[i]));
      assert.ok(worst <= 1, `tile at ${tile.rect.x},${tile.rect.y}: largest difference ${worst} (16-bit)`);
    }
    // A tile it doesn't hold with context: develop the region around it.
    assert.equal(session.tiles(recipe, [{ x: 0, y: 0, width: 32, height: 32 }], 1, () => false), 'outside');
    // Step tiles (between Fit and 100%) are shrunk from the whole picture, never from a region: develop the whole.
    assert.equal(session.tiles(recipe, rects, 2), 'outside');
  });
}


test('100% browser RAW tiles with strong lens distortion match the whole render', async () => {
  // Keep the fixture below the synthetic ramp's clipping point, so even a subpixel shift has visible evidence.
  const p = picture(1200, 840);
  for (let i = 0; i < p.data.length; i += 1) p.data[i] = 6000 + ((i * 2359 + (i >>> 7) * 7151) % 46000);
  const recipe: PhotoEdit = { exposure: 0, warmth: 0, colour: 0, lens: { distortion: -1 } };
  const tile = { x: 827, y: 608, width: 76, height: 64 };
  const area = regionSafe(recipe) ? regionFor([tile], null, p) : null;
  const stage = area ? cropRgb16(p, area) : { ...p, data: p.data.slice() };
  const at = area ? { x: area.x, y: area.y, fullWidth: p.width, fullHeight: p.height } : undefined;
  const session = new DetailSession('lens', stage, await stageFull(stage, recipe, undefined, at), at);
  const result = session.tiles(recipe, [tile]);
  assert.ok(result && result !== 'outside');
  const expected = cropRgb16(whole(p, recipe), tile).data;
  const observed = result[0].picture.data;
  let changed = 0, worst = 0;
  for (let i = 0; i < observed.length; i += 1) {
    const delta = Math.abs(observed[i] - expected[i]);
    if (delta) changed += 1;
    worst = Math.max(worst, delta);
  }
  assert.equal(changed, 0, `expected exact 16-bit samples; ${changed} of ${observed.length} differed (max ${worst})`);
});

test('only full-frame geometry rules out partial browser develop; desktop stages after full-frame lens correction', () => {
  const neutral = { exposure: 0, warmth: 0, colour: 0 };
  const lenses: NonNullable<PhotoEdit['lens']>[] = [
    { distortion: 0.6 },
    { distortion: -0.6 },
    { profile: { name: 'Test lens', distortion: { model: 'poly3', k: [0.08], scale: 1 } } },
  ];
  for (const lens of lenses) {
    assert.equal(regionSafe({ ...neutral, lens }), false);
    assert.equal(areaSafe({ ...neutral, lens }), true, 'desktop keeps full source sampling');
  }
  assert.equal(regionSafe({ ...neutral, lens: { distortion: 0, vignetting: 0.5 } }), true);
  assert.equal(regionSafe({ ...neutral, lens: { profile: { name: 'Test lens', vignetting: { k: [-0.4, 0, 0], scale: 1 } } } }), true);
});

test('native viewport-area step tiles share the exact whole-frame sample grid across a denoise lift change', async () => {
  const full = picture(751, 489);
  // An area that starts off-grid and ends at the odd-sized full frame's right and bottom.
  const area = { x: 133, y: 71, width: 618, height: 418 };
  const region = { x: area.x, y: area.y, fullWidth: full.width, fullHeight: full.height };
  const before = { exposure: 0.4, warmth: 0, colour: 0, denoiseOwn: 0.25, sharpen: 0.6, texture: 0.4, clarity: 0.6 };
  const after = { ...before, exposure: 0.7 };
  const { editStageRgb16Area } = await import('../../core/master16');
  const old = new DetailSession('raw', await editStageRgb16Area(full, before, undefined, async () => null, area), await stageFull({ ...full, data: full.data.slice() }, before), region, true);
  const stage = { ...full, data: full.data.slice() };
  const key = await stageFull(stage, after);
  assert.notEqual(old.stageKey, key, 'the slider crossed a denoise stage boundary');
  const exact = new DetailSession('raw', stage, key);
  const stagedArea = await editStageRgb16Area(full, after, undefined, async () => null, area);
  const native = new DetailSession('raw', stagedArea, key, region, true);
  const browser = new DetailSession('raw', stagedArea, key, region);
  for (const step of [2, 4]) {
    const requests = [{ x: 296, y: 258, width: 132, height: 97 }, { x: 604, y: 400, width: 147, height: 89 }];
    assert.equal(old.tiles(after, requests, step), null);
    assert.equal(browser.tiles(after, requests, step), 'outside', 'browser region policy did not change');
    const tiles = native.tiles(after, requests, step);
    assert.ok(tiles && tiles !== 'outside', 'the native viewport preserved exact available detail');
    assert.deepEqual(tiles, exact.tiles(after, requests, step), 'the bounded restage preserves whole-frame 16-bit values');
    assert.equal(native.tiles(after, [{ x: 134, y: 180, width: 128, height: 64 }], step), 'outside', 'missing finish halo cannot edge-clamp against a partial frame');
  }
});

test('viewport batch validates first and renders the first tile without finishing its neighbours', async () => {
  const recipe = { exposure: 0.6, warmth: 0, colour: 0, sharpen: 0.4 };
  const source = picture();
  const staged = { ...source, data: source.data.slice() };
  const session = new DetailSession('a', staged, await stageFull(staged, recipe));
  const centre = { x: 64, y: 32, width: 64, height: 64 };
  const neighbour = { ...centre, x: 128 };
  const stream = session.iterateTiles(recipe, [centre, neighbour]);
  assert.ok(stream && stream !== 'outside');
  assert.equal(session.finishes, 0);
  const first = stream.next();
  assert.ok(!first.done);
  assert.deepEqual(first.value.rect, centre);
  assert.equal(session.finishes, 1);
  const expected = whole(source, recipe);
  assert.deepEqual(first.value.picture.data, cropRgb16(expected, centre).data);
  assert.deepEqual([...stream][0].picture.data, cropRgb16(expected, neighbour).data);
  assert.equal(session.finishes, 2);

  const region = new DetailSession('a', staged, session.stageKey, { x: 0, y: 0, fullWidth: source.width, fullHeight: source.height });
  assert.equal(region.iterateTiles(recipe, [centre, neighbour], 1, () => false), 'outside');
  assert.equal(region.finishes, 0, 'no partial pixels from an insufficient regional stage');
});
