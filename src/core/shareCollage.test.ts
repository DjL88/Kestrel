import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collageShapes } from './collage';
import { fillFromBest, layoutsFor, pagePixels, sufficiency, sufficiencyWord, windowPixels } from './shareCollage';

test('layouts are offered by how many photos there are', () => {
  for (const id of layoutsFor(3)) assert.equal(collageShapes(id).length, 3);
  assert.ok(layoutsFor(4).includes('grid'));
  assert.ok(layoutsFor(2).includes('diagonal'));
  assert.ok(layoutsFor(9).length > 0, 'no exact layout: the nearest are offered');
});

test('page sizes: Instagram 4:5 at 2160 × 2700, square, A4 at 300 ppi', () => {
  assert.deepEqual(pagePixels('ig45'), { width: 2160, height: 2700 });
  assert.deepEqual(pagePixels('square'), { width: 2160, height: 2160 });
  const a4 = pagePixels('a4');
  assert.ok(Math.abs(a4.width - 2480) <= 1 && Math.abs(a4.height - 3508) <= 1, JSON.stringify(a4));
});

test('pixel sufficiency: how many times the pixels a window needs, in words', () => {
  const win = windowPixels({ width: 44, height: 44 }, 2, { width: 2160, height: 2700 });
  assert.equal(sufficiency({ width: 6000, height: 4000 }, win), Math.round((4000 / win.height) * 10) / 10);
  assert.equal(sufficiencyWord(sufficiency({ width: 6000, height: 4000 }, win)), 'plenty');
  assert.equal(sufficiencyWord(sufficiency({ width: 800, height: 600 }, win)), 'enlarged');
  assert.ok(sufficiency({ width: 6000, height: 4000 }, win, 4) < sufficiency({ width: 6000, height: 4000 }, win), 'zooming in needs more');
  assert.equal(sufficiency({ width: 0, height: 4 }, win), 0);
});

test('fill from my best: one per part of the day, best of each, in time order', () => {
  const photos = [
    { id: 'a1', scene: 0, score: 60, takenAt: 100, order: 0 },
    { id: 'a2', scene: 0, score: 90, takenAt: 110, order: 1 },
    { id: 'b1', scene: 1, score: 70, takenAt: 300, order: 2 },
    { id: 'c1', scene: 2, score: 40, takenAt: 500, order: 3 },
  ];
  assert.deepEqual(fillFromBest(photos, 3), ['a2', 'b1', 'c1']);
  assert.deepEqual(fillFromBest(photos, 2), ['a2', 'b1'], 'the best parts when there are more parts than windows');
  assert.deepEqual(fillFromBest(photos, 4), ['a1', 'a2', 'b1', 'c1'], 'made up from the next best');
});
