import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, sanitiseSettings } from './settings';
import { poolWords } from './PixelDebug';

test('Faster saves is off by default, and kept when saved', () => {
  assert.equal(DEFAULT_SETTINGS.fasterSaves, false);
  assert.equal(sanitiseSettings({}).fasterSaves, false);
  assert.equal(sanitiseSettings({ fasterSaves: 'yes' }).fasterSaves, false);
  assert.equal(sanitiseSettings({ fasterSaves: true }).fasterSaves, true);
});

test('the pixel/queue readout says how many photos are developed at once, from what, and how many run now', () => {
  assert.deepEqual(poolWords(null), []);
  assert.deepEqual(poolWords({ size: 1, memoryFrom: 'device', running: 0 }), ['Develops at once 1 (browser memory), running 0']);
  assert.deepEqual(poolWords({ size: 3, memoryFrom: 'setting', running: 2 }), ['Develops at once 3 (Faster saves), running 2']);
  assert.deepEqual(poolWords({ size: 2, memoryFrom: 'measured', running: 1 }), ['Develops at once 2 (measured free memory), running 1']);
});
