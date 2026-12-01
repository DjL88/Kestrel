import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRowsCols, gridOffset, pieceBox, planGrid, postNumber, touches } from './gridSplit';

test('a grid split: tiles touch row by row, share one whole-pixel size, keep their shape and never exceed the photo', () => {
  for (const [W, H] of [[8256, 5504], [6000, 4000], [4000, 6000], [8000, 2000], [1001, 999]]) {
    for (const [rows, cols] of [[1, 3], [2, 3], [3, 3], [4, 4], [2, 2], [3, 1]]) {
      for (const aspect of [1, 4 / 5, 9 / 16]) {
        const plan = planGrid({ width: W, height: H, rows, cols, tileAspect: aspect, subject: null })!;
        const label = `${W}×${H} ${rows}×${cols} ${aspect}`;
        assert.equal(plan.tiles.length, rows * cols, label);
        for (const t of plan.tiles) {
          assert.ok(Number.isInteger(t.x) && Number.isInteger(t.y) && Number.isInteger(t.width) && Number.isInteger(t.height), label);
          assert.equal(t.width, plan.tileSize.width);
          assert.equal(t.height, plan.tileSize.height);
          assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.width <= W && t.y + t.height <= H, `${label}: inside the photo`);
        }
        for (let r = 0; r < rows; r += 1) {
          for (let c = 1; c < cols; c += 1) {
            const a = plan.tiles[r * cols + c - 1], b = plan.tiles[r * cols + c];
            assert.equal(b.x, a.x + a.width, `${label}: no column gap or overlap`);
            assert.equal(b.y, a.y);
          }
          if (r > 0) assert.equal(plan.tiles[r * cols].y, plan.tiles[(r - 1) * cols].y + plan.tileSize.height, `${label}: no row gap or overlap`);
        }
        assert.ok(Math.abs(plan.tileSize.width / plan.tileSize.height - aspect) < 0.02, `${label}: tile shape kept`);
        // Largest: a whole tile more in either direction would not fit.
        assert.ok((plan.tileSize.width + 1) * cols > W || Math.round((plan.tileSize.width + 1) / aspect) * rows > H, `${label}: as large as fits`);
      }
    }
  }
  assert.equal(planGrid({ width: 0, height: 10, rows: 3, cols: 3, tileAspect: 1, subject: null }), null);
});

test('grid sizes stay 1–4 each way and at least two tiles', () => {
  assert.deepEqual(cleanRowsCols(9, 0), { rows: 4, cols: 1 });
  assert.deepEqual(cleanRowsCols(1, 1), { rows: 1, cols: 2 });
  assert.deepEqual(cleanRowsCols(NaN, 3), { rows: 3, cols: 3 });
});

test('the grid centres on the subject and the person can slide it, which reads back', () => {
  const subject = { x: 0.75, y: 0.4, w: 0.1, h: 0.2 };
  const plan = planGrid({ width: 9000, height: 3000, rows: 1, cols: 2, tileAspect: 1, subject })!;
  assert.equal(plan.free, 'x');
  assert.ok(plan.area.x <= subject.x * 9000 && plan.area.x + plan.area.width >= (subject.x + subject.w) * 9000, 'the subject is in the grid');
  const left = planGrid({ width: 9000, height: 3000, rows: 1, cols: 2, tileAspect: 1, subject, offset: -1 })!;
  assert.equal(left.area.x, 0);
  assert.equal(gridOffset(left, 9000, 3000), -1);
  const tall = planGrid({ width: 3000, height: 9000, rows: 2, cols: 2, tileAspect: 1, subject: null, offset: 1 })!;
  assert.equal(tall.free, 'y');
  assert.equal(tall.area.y + tall.area.height, 9000);
  assert.equal(gridOffset(tall, 3000, 9000), 1);
});

test('tiles are posted bottom-right first, so the profile reads in order', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => postNumber(i, 9)), [9, 8, 7, 6, 5, 4, 3, 2, 1]);
});

test('a mark over a join is drawn in each piece at the same place, so the halves meet exactly', () => {
  const plan = planGrid({ width: 3000, height: 1000, rows: 1, cols: 3, tileAspect: 1, subject: null })!;
  const mark = { x: 900, y: 700, width: 300, height: 100 }; // across the first join (x = 1000)
  const pieces = plan.tiles.filter((t) => touches(mark, t));
  assert.equal(pieces.length, 2);
  const [a, b] = pieces.map((t) => pieceBox(mark, t));
  assert.equal(b.x - a.x, -plan.tileSize.width, 'the second piece draws the mark one tile further left');
  assert.equal(a.y, b.y);
  assert.deepEqual(pieceBox(mark, plan.tiles[0], 0.5), { x: 450, y: 350, width: 150, height: 50 });
  assert.equal(touches(mark, plan.tiles[2]), false);
});
