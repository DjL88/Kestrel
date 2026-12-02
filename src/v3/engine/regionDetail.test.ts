import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaSafe, padded, regionCovers, regionFor, regionMargin, regionSafe } from './regionDetail';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';

const Z8 = { width: 8256, height: 5504 };

test('the region is the tiles and a nearby subject, each with 30% either side, plus the edit\'s context', () => {
  const tiles = [{ x: 3072, y: 2048, width: 512, height: 512 }, { x: 3584, y: 2048, width: 512, height: 512 }];
  // Tiles alone: their 1024 x 512 extent, padded 30% each side (307 and 154 px), then the edit's context margin.
  const m = regionMargin(Z8);
  assert.equal(m, 256, 'at least 256 px (3% of the long edge would be 248)');
  const r = regionFor(tiles, null, Z8)!;
  assert.deepEqual([r.x, r.y], [Math.floor(3072 - 307.2) - m, Math.floor(2048 - 153.6) - m]);
  assert.deepEqual([r.x + r.width, r.y + r.height], [Math.ceil(4096 + 307.2) + m, Math.ceil(2560 + 153.6) + m]);
  assert.ok(regionCovers(r, tiles, Z8));
  // With a nearby subject off to the right, the region reaches it too.
  const withSubject = regionFor(tiles, { x: 0.55, y: 0.4, w: 0.1, h: 0.1 }, Z8)!;
  assert.ok(withSubject.x + withSubject.width >= Math.round(0.65 * 8256 + 0.1 * 8256 * 0.3), 'the padded subject is inside');
  // A small viewport of a 45 MP frame is a fraction of it.
  const area = (withSubject.width * withSubject.height) / (Z8.width * Z8.height);
  assert.ok(area < 0.35, `region is ${Math.round(area * 100)}% of the frame`);
});

test('the region is clipped to the picture, and needs no margin at the picture\'s own edges', () => {
  const corner = [{ x: 0, y: 0, width: 512, height: 512 }];
  const r = regionFor(corner, null, Z8)!;
  assert.equal(r.x, 0);
  assert.equal(r.y, 0);
  assert.ok(regionCovers(r, corner, Z8), 'a corner tile is covered by a region that starts at the corner');
  assert.deepEqual(padded({ x: 8000, y: 5400, width: 256, height: 104 }, Z8), { x: 7923, y: 5368, width: 333, height: 136 });
  assert.equal(regionFor([], null, Z8), null);
});

test('a region covers tiles inside it with context, not ones near its inner edges', () => {
  const region = { x: 2000, y: 1000, width: 3000, height: 2000 };
  const m = regionMargin(Z8);
  assert.ok(regionCovers(region, [{ x: 2000 + m, y: 1000 + m, width: 512, height: 512 }], Z8));
  assert.equal(regionCovers(region, [{ x: 2000 + m - 1, y: 1000 + m, width: 512, height: 512 }], Z8), false);
  assert.equal(regionCovers(region, [{ x: 4600, y: 2600, width: 512, height: 512 }], Z8), false, 'past the far edge: develop the next region');
});

test('only edits that are the same on part of the picture use the region develop', () => {
  assert.equal(regionSafe({} as PhotoEdit), true);
  assert.equal(regionSafe({ exposure: 0.3, contrast: 0.1, saturation: 0.2 } as unknown as PhotoEdit), true);
  assert.equal(regionSafe({ denoiseOwn: 1 } as PhotoEdit), false, 'own denoise reads the whole frame');
  assert.equal(regionSafe({ heal: [{ x: 0.5, y: 0.5, r: 0.01 }] } as unknown as PhotoEdit), false, 'heal copies from anywhere');
  assert.equal(regionSafe({ vignette: 0.3 } as unknown as PhotoEdit), false, 'not tile-safe');
});

test('the region develop is the default develop: never used with the highlights brought back', () => {
  assert.equal(regionSafe({ ...DEFAULT_EDIT, recoveryEv: -1.5 }), false);
  assert.equal(regionSafe({ ...DEFAULT_EDIT }), true);
});

test('the desktop region (areaSafe): own denoise, healing and highlights back are fine; denoise zones and whole-frame finishes are not', () => {
  assert.equal(areaSafe({ exposure: 1, warmth: 0, colour: 0, denoiseOwn: 0.6, denoise: 0.5 }), true, 'own denoise: whole-frame model, region tiles');
  assert.equal(areaSafe({ exposure: 0, warmth: 0, colour: 0, heal: [{ id: 'h1', x: 0.5, y: 0.5, sx: 0.4, sy: 0.4, r: 0.02, mode: 'heal' }] } as PhotoEdit), true, 'healing runs on the whole picture first');
  assert.equal(areaSafe({ exposure: 0, warmth: 0, colour: 0, denoiseZones: { shadows: 0.5 } }), false, 'denoise zones keep the whole stage');
  assert.equal(areaSafe({ exposure: 0, warmth: 0, colour: 0, vignette: { amount: -0.4 } } as PhotoEdit), false, 'a whole-frame finish keeps the whole stage');
});

test('a far-away subject cannot turn a small viewport into a full-frame develop', () => {
  const tiles = [{ x: 0, y: 0, width: 1024, height: 1024 }];
  const visible = regionFor(tiles, null, Z8)!;
  const distant = { x: 0.85, y: 0.8, w: 0.12, h: 0.15 };
  const planned = regionFor(tiles, distant, Z8)!;
  assert.deepEqual(planned, visible);
  assert.ok(regionCovers(planned, tiles, Z8));
  assert.ok(planned.width * planned.height < Z8.width * Z8.height / 10);
  // When the subject is requested in its own right, it is still developed.
  const subjectOnly = regionFor([], distant, Z8)!;
  assert.ok(regionCovers(subjectOnly, [{ x: 7200, y: 4600, width: 512, height: 512 }], Z8));
});

test('an overlapping subject can still be prefetched without increasing the region excessively', () => {
  const tiles = [{ x: 3072, y: 2048, width: 1024, height: 1024 }];
  const visible = regionFor(tiles, null, Z8)!;
  const planned = regionFor(tiles, { x: 0.45, y: 0.4, w: 0.08, h: 0.1 }, Z8)!;
  assert.ok(regionCovers(planned, tiles, Z8));
  assert.ok(regionCovers(planned, [{ x: 3800, y: 2300, width: 500, height: 400 }], Z8));
  assert.ok(planned.width * planned.height <= 2 * visible.width * visible.height);
});

test('viewport coverage and prefetch area remain bounded across 10,000 deterministic cases', () => {
  let seed = 42;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < 10_000; i++) {
    const x = Math.floor(random() * Z8.width), y = Math.floor(random() * Z8.height);
    const width = Math.min(Z8.width - x, 1 + Math.floor(random() * 2048));
    const height = Math.min(Z8.height - y, 1 + Math.floor(random() * 2048));
    const tiles = [{ x, y, width, height }];
    const sx = random(), sy = random();
    const subject = { x: sx, y: sy, w: random() * (1 - sx), h: random() * (1 - sy) };
    const region = regionFor(tiles, subject, Z8)!;
    const visible = regionFor(tiles, null, Z8)!;
    assert.ok(regionCovers(region, tiles, Z8));
    assert.ok(region.x >= 0 && region.y >= 0 && region.x + region.width <= Z8.width && region.y + region.height <= Z8.height);
    assert.ok(region.width * region.height <= 2 * visible.width * visible.height);
  }
});
