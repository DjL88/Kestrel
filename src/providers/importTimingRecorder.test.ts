import assert from 'node:assert/strict';
import test from 'node:test';
import {
  beginImportTimings, endImportTimings, importTimingsVersion, lastImportTimings, resetImportTimings, startImportStep,
  subscribeImportTimings, timedImportStep,
} from './importTimingRecorder';

test('nothing is held until an import starts, and steps outside an import only leave a measure', async () => {
  resetImportTimings();
  performance.clearMeasures();
  assert.equal(lastImportTimings(), null);
  assert.equal(await timedImportStep('exif', async () => 'parsed'), 'parsed');
  assert.equal(lastImportTimings(), null);
  assert.equal(performance.getEntriesByType('measure').filter((entry) => entry.name === 'inflight:import:exif').length, 1,
    'named inflight:import:*, clear of the inflight:thumb:* names');
});

test('one import: steps are summarised, the error passes through, and the finished figures stay put', async () => {
  resetImportTimings();
  let heard = 0;
  const stop = subscribeImportTimings(() => { heard += 1; });
  const before = importTimingsVersion();
  beginImportTimings(3, 'browser');
  assert.equal(lastImportTimings()?.running, true);
  await timedImportStep('read', async () => new Uint8Array(4));
  const failure = new Error('changed while being imported');
  await assert.rejects(timedImportStep('fingerprint', async () => { throw failure; }), (reason) => reason === failure);
  const headDone = startImportStep('head');
  headDone();
  headDone(); // a second call is not a second sample
  endImportTimings('done', 2);
  await timedImportStep('read', async () => undefined); // a read still in flight after the end
  const summary = lastImportTimings()!;
  assert.equal(summary.running, false);
  assert.equal(summary.picked, 3);
  assert.equal(summary.added, 2);
  assert.equal(summary.outcome, 'done');
  assert.deepEqual(summary.rows.map((row) => [row.stage, row.count]), [['read', 1], ['head', 1], ['fingerprint', 1]]);
  assert.equal(heard, 2, 'listeners hear the start and the finish, not every step');
  assert.equal(importTimingsVersion(), before + 2);
  stop();
});

test('a new import replaces the last one', async () => {
  resetImportTimings();
  beginImportTimings(5, 'browser');
  await timedImportStep('exif', async () => undefined);
  endImportTimings('cancelled', 1);
  beginImportTimings(1, 'desktop app, linked from disk');
  const summary = lastImportTimings()!;
  assert.equal(summary.picked, 1);
  assert.equal(summary.route, 'desktop app, linked from disk');
  assert.deepEqual(summary.rows, []);
  endImportTimings('done', 1);
  resetImportTimings();
});
