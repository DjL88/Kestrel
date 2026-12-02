import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaSafe, padded, regionCovers, regionFor, regionMargin, regionSafe } from './regionDetail';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';

const Z8 = { width: 8256, height: 5504 };

test('the region is the tiles and the subject, each with 30% either side, plus the edit\'s context', () => {
  const tiles = [{ x: 3072, y: 2048, width: 512, height: 512 }, { x: 3584, y: 2048, width: 512, height: 512 }];
  // Tiles alone: their 1024 x 512 extent, padded 30% each side (307 and 154 px), then the edit's context margin.
  const m = regionMargin(Z8);
  assert.equal(m, 256, 'at least 256 px (3% of the long edge would be 248)');
  const r = regionFor(tiles, null, Z8)!;
  assert.deepEqual([r.x, r.y], [Math.floor(3072 - 307.2) - m, Math.floor(2048 - 153.6) - m]);
  assert.deepEqual([r.x + r.width, r.y + r.height], [Math.ceil(4096 + 307.2) + m, Math.ceil(2560 + 153.6) + m]);
  assert.ok(regionCovers(r, tiles, Z8));
  // With a subject off to the right, the region reaches it too.
  const withSubject = regionFor(tiles, { x: 0.7, y: 0.4, w: 0.1, h: 0.1 }, Z8)!;
  assert.ok(withSubject.x + withSubject.width >= Math.round(0.8 * 8256 + 0.1 * 8256 * 0.3), 'the padded subject is inside');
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
