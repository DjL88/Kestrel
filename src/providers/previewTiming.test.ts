import assert from 'node:assert/strict';
import test from 'node:test';
import { measureStep, timedStep, timedWait } from './previewTiming';

const measures = (name: string) => performance.getEntriesByType('measure').filter((entry) => entry.name === name);

test('timedWait records a measure named inflight:<step> and passes the result through', async () => {
  performance.clearMeasures();
  const result = await timedWait('test:wait', async () => { await new Promise((resolve) => setTimeout(resolve, 5)); return 42; });
  assert.equal(result, 42);
  const [entry] = measures('inflight:test:wait');
  assert.ok(entry, 'a measure was recorded');
  assert.ok(entry.duration >= 0);
});

test('timedWait rethrows the step’s own error, and still records how long it took', async () => {
  performance.clearMeasures();
  const failure = new Error('read failed');
  await assert.rejects(timedWait('test:fails', async () => { throw failure; }), (reason) => reason === failure);
  assert.equal(measures('inflight:test:fails').length, 1);
  assert.throws(() => timedStep('test:sync-fails', () => { throw failure; }), (reason) => reason === failure);
  assert.equal(measures('inflight:test:sync-fails').length, 1);
});

test('recording never throws, even where performance.measure does', async () => {
  const original = performance.measure;
  performance.measure = (() => { throw new TypeError('no measure options here'); }) as typeof performance.measure;
  try {
    assert.doesNotThrow(() => measureStep('test:broken', performance.now()));
    assert.equal(await timedWait('test:broken', async () => 'ok'), 'ok');
    assert.equal(timedStep('test:broken', () => 'still ok'), 'still ok');
  } finally {
    performance.measure = original;
  }
});
