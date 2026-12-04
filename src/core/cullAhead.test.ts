import test from 'node:test';
import assert from 'node:assert/strict';
import { cullAheadIds, frontLoad } from './cullAhead';

const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);

test('the photo on screen, then the frames ahead, then two behind', () => {
  assert.deepEqual(cullAheadIds(ids, 'p5', 3, 2), ['p5', 'p6', 'p7', 'p8', 'p4', 'p3']);
  assert.deepEqual(cullAheadIds(ids, null, 2, 2), ['p0', 'p1', 'p2']);
  assert.deepEqual(cullAheadIds(ids, 'p29', 5, 1), ['p29', 'p28']);
});

test('front-loading keeps every item and the rest in order', () => {
  const q = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(frontLoad(q, (x) => x, ['d', 'x', 'b']), ['d', 'b', 'a', 'c', 'e']);
  assert.deepEqual(frontLoad(q, (x) => x, []), q);
});
