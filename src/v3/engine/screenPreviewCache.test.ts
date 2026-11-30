import assert from 'node:assert/strict';
import test from 'node:test';
import { SCREEN_PREVIEW_LIMIT, ScreenPreviewCache } from './screenPreviewCache';

function cache(limit?: number) {
  const revoked: string[] = [];
  const evicted: string[] = [];
  const c = new ScreenPreviewCache((id, url) => { evicted.push(id); revoked.push(url); }, limit);
  return { c, revoked, evicted };
}

test('the screen previews held never exceed 8, and each one let go is revoked, oldest first', () => {
  assert.equal(SCREEN_PREVIEW_LIMIT, 8);
  const { c, revoked, evicted } = cache();
  for (let i = 1; i <= 12; i += 1) {
    c.put(`p${i}`, `blob:${i}`);
    assert.ok(c.size <= SCREEN_PREVIEW_LIMIT, `held ${c.size} after ${i}`);
  }
  assert.equal(c.size, 8);
  assert.deepEqual(revoked, ['blob:1', 'blob:2', 'blob:3', 'blob:4']);
  assert.deepEqual(evicted, ['p1', 'p2', 'p3', 'p4']);
  assert.equal(c.get('p1'), null);
  assert.equal(c.get('p12'), 'blob:12');
});

test('a preview looked at again is kept over older ones (least recently used goes first)', () => {
  const { c, revoked } = cache(3);
  c.put('a', 'blob:a');
  c.put('b', 'blob:b');
  c.put('c', 'blob:c');
  assert.equal(c.get('a'), 'blob:a'); // a is now the newest
  c.put('d', 'blob:d');
  assert.deepEqual(revoked, ['blob:b']);
  assert.deepEqual(c.ids(), ['c', 'a', 'd']);
});

test('a new preview for the same photo revokes the old one; delete and clear revoke what they drop', () => {
  const { c, revoked } = cache(3);
  c.put('a', 'blob:a1');
  c.put('a', 'blob:a2');
  assert.deepEqual(revoked, ['blob:a1']);
  assert.equal(c.size, 1);
  c.put('a', 'blob:a2'); // the same URL again: nothing to revoke
  assert.deepEqual(revoked, ['blob:a1']);
  c.put('b', 'blob:b');
  c.delete('a');
  c.delete('missing');
  assert.deepEqual(revoked, ['blob:a1', 'blob:a2']);
  c.put('c', 'blob:c');
  c.clear();
  assert.deepEqual(revoked, ['blob:a1', 'blob:a2', 'blob:b', 'blob:c']);
  assert.equal(c.size, 0);
});

test('a limit below one is treated as one', () => {
  const { c, revoked } = cache(0);
  c.put('a', 'blob:a');
  c.put('b', 'blob:b');
  assert.equal(c.size, 1);
  assert.deepEqual(revoked, ['blob:a']);
});
