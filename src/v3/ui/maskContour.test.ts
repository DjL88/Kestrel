import assert from 'node:assert/strict';
import test from 'node:test';
import { maskContourPath } from './maskContour';

test('no threshold crossing means no invented frame border or coverage', () => {
  assert.equal(maskContourPath(new Float32Array(25), 5, 5, 1000, 500), '');
  assert.equal(maskContourPath(new Float32Array(25).fill(1), 5, 5, 1000, 500), '');
  assert.equal(maskContourPath(new Float32Array(24), 5, 5, 1000, 500), '');
});

test('a diagonal fractional crossing is interpolated between centres and reaches actual image edges', () => {
  const alpha = Float32Array.from([1, 0, 0.75, 0.25, 0.625, 0.375]);
  const before = alpha.slice();
  const path = maskContourPath(alpha, 2, 3, 2, 3);
  assert.match(path, /M1\.000 0\.000L1\.000 0\.500/);
  assert.match(path, /M1\.000 2\.500L1\.000 3\.000/);
  const bias = Float32Array.from([1, 0.25, 0.75, 0, 0.625, 0]);
  assert.match(maskContourPath(bias, 2, 3, 2, 3), /M1\.167 0\.500L0\.833 1\.500/);
  assert.deepEqual(alpha, before, 'presentation does not change mask weights');
});

test('a saddle preserves islands rather than connecting diagonal pixels across a tie', () => {
  const d = maskContourPath(Float32Array.from([1, 0, 0, 1]), 2, 2, 2, 2);
  assert.match(d, /M1\.000 0\.500L0\.500 1\.000/);
  assert.match(d, /M1\.500 1\.000L1\.000 1\.500/);
});
