import assert from 'node:assert/strict';
import test from 'node:test';
import {
  beginImportTimings, endImportTimings, importTimingsVersion, importTimingsWaiting, lastImportTimings, recordImportSpan,
  resetImportTimings, startImportStep, subscribeImportTimings, timedImportStep,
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

test('a step timed elsewhere is recorded from its own clock readings, and waits are kept apart', () => {
  resetImportTimings();
  beginImportTimings(1, 'desktop app, linked from disk');
  // At least 300 ms into the clock: in a freshly started test process `now - 300` would be negative, and a measure
  // cannot start before the clock's origin.
  const at = Math.max(performance.now(), 1_000);
  recordImportSpan('fingerprint-queue', at - 300, at - 100);
  recordImportSpan('fingerprint-native', at - 100, at);
  importTimingsWaiting(true);
  importTimingsWaiting(false);
  endImportTimings('done', 1);
  const summary = lastImportTimings()!;
  assert.deepEqual(summary.rows.map((row) => [row.stage, row.meanMs]), [['fingerprint-queue', 200], ['fingerprint-native', 100]]);
  assert.ok(summary.waitingS >= 0);
  assert.equal(performance.getEntriesByType('measure').filter((entry) => entry.name === 'inflight:import:fingerprint-native').length, 1);
  resetImportTimings();
});

test("a new import clears the last import's measures, so the timeline does not grow with every photo", async () => {
  resetImportTimings();
  performance.clearMeasures();
  const imported = () => performance.getEntriesByType('measure').filter((entry) => entry.name.startsWith('inflight:import:')).length;
  beginImportTimings(2, 'browser');
  await timedImportStep('read', async () => undefined);
  await timedImportStep('exif', async () => undefined);
  endImportTimings('done', 2);
  assert.equal(imported(), 2, 'the last import stays readable for a trace or the bench');
  performance.mark('inflight:thumb:kept');
  beginImportTimings(1, 'browser');
  assert.equal(imported(), 0);
  assert.equal(performance.getEntriesByName('inflight:thumb:kept').length, 1, 'other marks are left alone');
  endImportTimings('done', 1);
  resetImportTimings();
});
