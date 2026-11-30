import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BORDER_COLOURS, borderFill, cleanBorder, colourFromPhoto, planBorder, type BorderPlan } from './borderLayout';

/** Bands and photo tile the output exactly, without overlap. */
function assertTiles(plan: BorderPlan) {
  const { width, height } = plan.output;
  const covered = new Uint8Array(width * height);
  for (const box of [plan.photo, ...plan.bands]) {
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      assert.ok(x >= 0 && y >= 0 && x < width && y < height, 'inside the output');
      assert.equal(covered[y * width + x], 0, `overlap at ${x},${y}`);
      covered[y * width + x] = 1;
    }
  }
  assert.ok(covered.every((v) => v === 1), 'every pixel is photo or border');
}

test('no border: the photo is the whole shape', () => {
  const plan = planBorder({ shapeWidth: 1080, shapeHeight: 1350, spec: { kind: 'none', width: 10 } })!;
  assert.deepEqual(plan.photo, { x: 0, y: 0, width: 1080, height: 1350 });
  assert.deepEqual(plan.bands, []);
  assert.equal(plan.photoAspect, 0.8);
});

test('a border shrinks the photo inside the shape; the shape keeps its size', () => {
  const plan = planBorder({ shapeWidth: 1080, shapeHeight: 1080, spec: { kind: 'warmWhite', width: 5 } })!;
  assert.deepEqual(plan.output, { width: 1080, height: 1080 });
  assert.deepEqual(plan.photo, { x: 54, y: 54, width: 972, height: 972 });
  assert.equal(plan.detailsBand, null);
  assertTiles(plan);
});

test('a deeper bottom for details: the photo becomes the inner shape, and the band is given', () => {
  const plan = planBorder({ shapeWidth: 5504, shapeHeight: 5504, spec: { kind: 'warmWhite', width: 2, deeperBottom: true } })!;
  const side = Math.round(5504 * 0.02);
  assert.equal(plan.photo.x, side);
  assert.equal(plan.photo.width, 5504 - 2 * side);
  assert.ok(plan.photo.height < plan.photo.width, 'the photo inside is wider than tall');
  assert.equal(plan.detailsBand!.y, plan.photo.y + plan.photo.height);
  assert.ok(plan.detailsBand!.height >= Math.round(5504 * 0.06));
  assert.equal(plan.photoAspect, plan.photo.width / plan.photo.height);
  assertTiles(plan);
});

test('never upsized: too few pixels makes the whole output smaller, in proportion', () => {
  const plan = planBorder({ shapeWidth: 4000, shapeHeight: 5000, spec: { kind: 'black', width: 5 }, source: { width: 1800, height: 2300 } })!;
  assert.ok(plan.scale < 1);
  assert.ok(plan.photo.width <= 1800 && plan.photo.height <= 2300, JSON.stringify(plan.photo));
  assert.ok(plan.output.width < 4000 && plan.output.height < 5000);
  assert.ok(Math.abs(plan.output.width / plan.output.height - 0.8) < 0.002, 'the shape is kept');
  assertTiles(plan);
  // Enough pixels: unchanged.
  const enough = planBorder({ shapeWidth: 1080, shapeHeight: 1350, spec: { kind: 'black', width: 5 }, source: { width: 6000, height: 8000 } })!;
  assert.equal(enough.scale, 1);
  assert.deepEqual(enough.output, { width: 1080, height: 1350 });
});

test('randomised: tiles exactly, never upsized, width clamped to 15%', () => {
  let seed = 9;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < 200; i += 1) {
    const W = 40 + Math.floor(random() * 300), H = 40 + Math.floor(random() * 300);
    const spec = { kind: 'warmWhite' as const, width: random() * 30, deeperBottom: random() < 0.5 };
    const source = random() < 0.5 ? { width: 10 + Math.floor(random() * 400), height: 10 + Math.floor(random() * 400) } : null;
    const plan = planBorder({ shapeWidth: W, shapeHeight: H, spec, source });
    if (!plan) continue;
    assertTiles(plan);
    assert.ok(plan.output.width <= W && plan.output.height <= H);
    if (source) assert.ok(plan.photo.width <= source.width && plan.photo.height <= source.height);
    const side = plan.photo.x;
    assert.ok(side <= Math.round(Math.min(plan.output.width, plan.output.height) * 0.15) + 1);
  }
});

test('specs read back safely; fills', () => {
  assert.deepEqual(cleanBorder({ kind: 'gold' as never, width: 50 }), { kind: 'none', width: 0, deeperBottom: false });
  assert.deepEqual(cleanBorder({ kind: 'black', width: 50, deeperBottom: true }), { kind: 'black', width: 15, deeperBottom: true });
  assert.equal(borderFill({ kind: 'black', width: 3 }, null), BORDER_COLOURS.black);
  assert.equal(borderFill({ kind: 'fromPhoto', width: 3 }, '#AABBCC'), '#aabbcc');
  assert.equal(borderFill({ kind: 'none', width: 3 }, null), null);
  assert.equal(planBorder({ shapeWidth: 10, shapeHeight: 10, spec: { kind: 'black', width: 15, deeperBottom: true } })?.photo.height, 2, '10 px: 2 px top, 6 px deeper bottom');
});

test('colour from photo: the average colour, softened towards its grey', () => {
  const rgba = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) rgba.set([200, 100, 40, 255], i * 4);
  const colour = colourFromPhoto(rgba, 4, 4)!;
  assert.match(colour, /^#[0-9a-f]{6}$/);
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
  assert.ok(r > g && g > b, 'keeps the hue');
  assert.ok(r < 200 && b > 40, 'softened');
  assert.equal(colourFromPhoto(rgba, 5, 5), null);
});

test('a border can be any colour the person picks; a bad colour is no border', () => {
  assert.deepEqual(cleanBorder({ kind: 'custom', width: 4, colour: '#1A2B3C' }), { kind: 'custom', width: 4, deeperBottom: false, colour: '#1a2b3c' });
  assert.equal(borderFill(cleanBorder({ kind: 'custom', width: 4, colour: '#1A2B3C' }), null), '#1a2b3c');
  assert.deepEqual(cleanBorder({ kind: 'custom', width: 4, colour: 'teal' }), { kind: 'none', width: 0, deeperBottom: false });
});
