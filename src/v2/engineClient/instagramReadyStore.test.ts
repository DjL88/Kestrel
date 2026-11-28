import assert from 'node:assert/strict';
import test from 'node:test';
import { instagramReadyBusy, setInstagramReadyBusy } from './instagramReadyStore.ts';

test('the busy state tells its listeners once per change and can be unsubscribed', () => {
  let heard = 0;
  const stop = instagramReadyBusy.subscribe(() => { heard += 1; });
  assert.equal(instagramReadyBusy.getSnapshot(), false);
  setInstagramReadyBusy(true);
  setInstagramReadyBusy(true);
  assert.equal(instagramReadyBusy.getSnapshot(), true);
  assert.equal(heard, 1, 'no second call for the same state');
  setInstagramReadyBusy(false);
  assert.equal(heard, 2);
  stop();
  setInstagramReadyBusy(true);
  assert.equal(heard, 2, 'an unsubscribed listener hears nothing');
  setInstagramReadyBusy(false);
});
