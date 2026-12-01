import assert from 'node:assert/strict';
import test from 'node:test';
import { cullNextDetail, keyTime } from './cullPaint';

test('cull-next: the key event\'s time stamp when it is on this clock, else now', () => {
  assert.equal(keyTime(990, 1000), 990, 'a real key: from the event, wait included');
  assert.equal(keyTime(undefined, 1000), 1000);
  assert.equal(keyTime(5_000, 1000), 1000, 'a stamp in the future is another clock');
  assert.equal(keyTime(-60_000, 1000), 1000, 'a stamp a minute old is another clock');
});

test('cull-next: timed from the key to the moved-to photo painted, in whole ms', () => {
  const pending = { id: 'b', key: 'ArrowRight', at: 1000.2 };
  assert.deepEqual(cullNextDetail(pending, 'b', 'loupe', 'thumb', 1042.9), { id: 'b', ms: 43, key: 'ArrowRight', view: 'loupe', source: 'thumb' });
});

test('cull-next: another photo\'s picture, or no key waiting, is not a measurement', () => {
  assert.equal(cullNextDetail({ id: 'b', key: 'ArrowRight', at: 10 }, 'a', 'loupe', 'screen', 20), null);
  assert.equal(cullNextDetail(null, 'a', 'large', 'screen', 20), null);
});

test('cull-next: never negative (a clock read before the key time stamp)', () => {
  assert.equal(cullNextDetail({ id: 'b', key: 'ArrowDown', at: 50 }, 'b', 'large', 'screen', 49)?.ms, 0);
});
