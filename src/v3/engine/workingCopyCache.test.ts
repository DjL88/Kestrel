import assert from 'node:assert/strict';
import test from 'node:test';
import { keepWorkingCopy, WORKING_COPY_BYTES, WORKING_COPY_LIMIT } from './workingCopyCache';

// Use byte counts rather than allocating hundreds of MB: these are the exact RGB16 sizes the worker retains.
const picture = (w: number, h: number) => ({ data: { byteLength: w * h * 6 } });
test('large display previews retain the current frame without keeping two frames beyond the byte budget', () => {
  const cache = new Map<string, ReturnType<typeof picture>>();
  keepWorkingCopy(cache, 'a', picture(6144, 4096));
  keepWorkingCopy(cache, 'b', picture(6144, 4096));
  assert.deepEqual([...cache.keys()], ['b']);
  assert.ok([...cache.values()].reduce((n, p) => n + p.data.byteLength, 0) <= WORKING_COPY_BYTES);
  keepWorkingCopy(cache, 'square', picture(6144, 6144));
  assert.deepEqual([...cache.keys()], ['square'], 'keep one oversize current frame, never a second');
  keepWorkingCopy(cache, 'small', picture(2560, 1707));
  assert.deepEqual([...cache.keys()], ['small'], 'an oversized predecessor is released on navigation');
});

test('ordinary previews keep nearby photos, refreshed entries are newest, and both limits hold over mixed navigation', () => {
  const cache = new Map<string, ReturnType<typeof picture>>();
  for (let i = 0; i < 6; i++) keepWorkingCopy(cache, String(i), picture(2560, 1707));
  assert.equal([...cache.keys()].length, 6);
  keepWorkingCopy(cache, '0', picture(2560, 1707));
  keepWorkingCopy(cache, '6', picture(2560, 1707));
  assert.deepEqual([...cache.keys()], ['2', '3', '4', '5', '0', '6']);
  for (let i = 0; i < 100; i++) {
    const edge = [2560, 3240, 4320, 5076, 6144][i % 5];
    keepWorkingCopy(cache, String(i % 9), picture(edge, Math.round(edge * 2 / 3)));
    assert.equal([...cache.keys()].at(-1), String(i % 9));
    assert.ok(cache.size <= WORKING_COPY_LIMIT);
    assert.ok(cache.size === 1 || [...cache.values()].reduce((n, p) => n + p.data.byteLength, 0) <= WORKING_COPY_BYTES);
  }
});
