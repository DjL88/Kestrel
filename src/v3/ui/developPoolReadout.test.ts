import assert from 'node:assert/strict';
import test from 'node:test';
import { poolWords } from './PixelDebug';

test('the pixel/queue readout says how many photos are developed at once, from what, and how many run now', () => {
  assert.deepEqual(poolWords(null), []);
  assert.deepEqual(poolWords({ size: 1, memoryFrom: 'device', running: 0 }), ['Develops at once 1 (browser memory), running 0']);
  assert.deepEqual(poolWords({ size: 2, memoryFrom: 'measured', running: 1 }), ['Develops at once 2 (measured free memory), running 1']);
});
