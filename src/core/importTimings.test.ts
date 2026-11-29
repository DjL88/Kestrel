import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IMPORT_STAGES, MAX_SAMPLES_PER_STAGE, createImportTimingLog, finishImportTimingLog, formatImportTimings, importRoute,
  markImportWaiting, photosPerMinute, platformName, recordImportStage, summariseImportTimings,
} from './importTimings';

test('step names never change: reports from different builds are compared by them', () => {
  assert.deepEqual([...IMPORT_STAGES], ['load-one', 'take-wait', 'read', 'head', 'fingerprint-queue', 'fingerprint-native', 'fingerprint', 'exif', 'previews', 'app-copy', 'idb-copy']);
});

test('a summary gives count, mean, median, longest and total per step, in the fixed step order', () => {
  const log = createImportTimingLog(4, 1_000, 'browser');
  for (const ms of [10, 30, 20, 40]) recordImportStage(log, 'fingerprint', ms);
  recordImportStage(log, 'read', 5);
  recordImportStage(log, 'read', 7);
  finishImportTimingLog(log, 'done', 4, 3_500);
  const summary = summariseImportTimings(log, 99_999);
  assert.deepEqual(summary.rows.map((row) => row.stage), ['read', 'fingerprint']);
  assert.deepEqual(summary.rows[1], { stage: 'fingerprint', count: 4, meanMs: 25, medianMs: 25, maxMs: 40, totalS: 0.1, medianFromSample: false });
  assert.equal(summary.rows[0].medianMs, 6);
  assert.equal(summary.elapsedS, 2.5, 'elapsed uses the finish time, not now');
  assert.equal(summary.running, false);
  assert.equal(summary.added, 4);
  assert.equal(photosPerMinute(summary), 96);
});

test('a running import has no rate and its elapsed time runs to now', () => {
  const log = createImportTimingLog(10, 0, 'desktop app, linked from disk');
  recordImportStage(log, 'head', 12);
  const summary = summariseImportTimings(log, 4_000);
  assert.equal(summary.running, true);
  assert.equal(summary.elapsedS, 4);
  assert.equal(summary.added, undefined);
  assert.equal(photosPerMinute(summary), null, 'never a rate guessed from a half-finished import');
});

test('nonsense durations, unknown steps and steps after the finish are ignored, never thrown', () => {
  const log = createImportTimingLog(1, 0, 'browser');
  for (const ms of [Number.NaN, -1, Number.POSITIVE_INFINITY]) recordImportStage(log, 'exif', ms);
  recordImportStage(log, 'not-a-step' as never, 5);
  assert.equal(log.stages.size, 0);
  finishImportTimingLog(log, 'cancelled', 0, 100);
  recordImportStage(log, 'exif', 5);
  assert.equal(log.stages.size, 0, 'a read still in flight after Stop does not change the finished figures');
  finishImportTimingLog(log, 'done', 9, 900);
  assert.equal(log.outcome, 'cancelled', 'finishing twice keeps the first outcome');
  assert.equal(photosPerMinute(summariseImportTimings(log, 0)), null, 'nothing added, no rate');
});

test('beyond the sample cap the count, total and longest stay exact and the median is marked as from a sample', () => {
  const log = createImportTimingLog(MAX_SAMPLES_PER_STAGE + 10, 0, 'browser');
  for (let n = 0; n < MAX_SAMPLES_PER_STAGE; n += 1) recordImportStage(log, 'previews', 1);
  for (let n = 0; n < 10; n += 1) recordImportStage(log, 'previews', 1_000);
  finishImportTimingLog(log, 'done', MAX_SAMPLES_PER_STAGE + 10, 60_000);
  const [row] = summariseImportTimings(log, 0).rows;
  assert.equal(row.count, MAX_SAMPLES_PER_STAGE + 10);
  assert.equal(row.maxMs, 1_000);
  assert.equal(row.medianMs, 1);
  assert.equal(row.medianFromSample, true);
  assert.match(formatImportTimings(summariseImportTimings(log, 0)), /~1 /);
  assert.match(formatImportTimings(summariseImportTimings(log, 0)), /median of the first 4096 photos only/);
});

test('the copied report is a plain table with the build, and says that steps overlap', () => {
  const log = createImportTimingLog(2, 0, 'desktop app, linked from disk');
  recordImportStage(log, 'fingerprint-native', 850);
  recordImportStage(log, 'fingerprint-native', 870);
  finishImportTimingLog(log, 'done', 2, 2_000);
  const text = formatImportTimings(summariseImportTimings(log, 0), { revision: 'd9ae51abc123', builtAt: '2026-11-28T10:00:00Z', platform: 'Windows' });
  const lines = text.split('\n');
  assert.equal(lines[0], 'Kestrel import timings');
  assert.ok(lines.includes('build: d9ae51abc123 (2026-11-28T10:00:00Z)'));
  assert.ok(lines.includes('platform: Windows'));
  assert.ok(lines.includes('route: desktop app, linked from disk'));
  assert.ok(lines.includes('photos: 2 picked, 2 added'));
  assert.ok(lines.includes('outcome: done'));
  assert.ok(lines.includes('elapsed: 2.0 s'));
  assert.ok(lines.includes('paused or waiting for other tasks: 0.0 s'));
  assert.ok(lines.includes('photos per minute: 60.0'));
  const header = lines.find((line) => line.startsWith('step'));
  assert.ok(header && /n\s+mean ms\s+median ms\s+max ms\s+total s/.test(header));
  assert.match(text, /^fingerprint-native\s+2\s+860\s+860\s+870\s+1\.7$/m);
  assert.match(text, /step totals can add up to more than the elapsed time/);
});

test('an unknown build, a running import and no recorded steps are said plainly', () => {
  const log = createImportTimingLog(3, 0, 'browser');
  const text = formatImportTimings(summariseImportTimings(log, 500));
  assert.match(text, /^build: unknown$/m);
  assert.match(text, /^photos: 3 picked, unknown added$/m);
  assert.match(text, /^outcome: still running$/m);
  assert.match(text, /^photos per minute: unknown$/m);
  assert.match(text, /No steps were recorded\./);
});

test('route and platform names', () => {
  assert.equal(importRoute({ desktop: true, mobile: false, linked: true }), 'desktop app, linked from disk');
  assert.equal(importRoute({ desktop: true, mobile: false, linked: false }), 'desktop app');
  assert.equal(importRoute({ desktop: true, mobile: true, linked: true }), 'phone or tablet app');
  assert.equal(importRoute({ desktop: false, mobile: false, linked: false }), 'browser');
  assert.equal(platformName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'), 'Windows');
  assert.equal(platformName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'), 'macOS');
  assert.equal(platformName('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'iOS or iPadOS');
  assert.equal(platformName('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), 'Android');
  assert.equal(platformName('Mozilla/5.0 (X11; Linux x86_64)'), 'Linux');
  assert.equal(platformName(''), 'unknown');
});

test('time paused or waiting for other tasks is reported on its own and left out of photos per minute', () => {
  const log = createImportTimingLog(10, 0, 'desktop app, linked from disk');
  markImportWaiting(log, true, 0); // queued behind another task at the start
  markImportWaiting(log, false, 5_000);
  markImportWaiting(log, false, 6_000); // running again: no change
  markImportWaiting(log, true, 20_000); // the person paused it
  markImportWaiting(log, true, 30_000); // still paused: the wait keeps its start
  const running = summariseImportTimings(log, 50_000);
  assert.equal(running.waitingS, 35, 'an open wait counts up to now');
  markImportWaiting(log, false, 80_000);
  finishImportTimingLog(log, 'done', 10, 95_000);
  markImportWaiting(log, true, 96_000); // after the finish: ignored
  const summary = summariseImportTimings(log, 200_000);
  assert.equal(summary.elapsedS, 95);
  assert.equal(summary.waitingS, 65);
  assert.equal(photosPerMinute(summary), 20, '10 photos in the 30 s it was working, not in 95 s');
  const text = formatImportTimings(summary);
  assert.match(text, /^elapsed: 95\.0 s$/m);
  assert.match(text, /^paused or waiting for other tasks: 65\.0 s$/m);
  assert.match(text, /^photos per minute: 20\.0 \(not counting paused or waiting time\)$/m);
});

test('a wait still open when the import finishes ends with it, and an import that only waited has no rate', () => {
  const log = createImportTimingLog(2, 1_000, 'browser');
  markImportWaiting(log, true, 1_000);
  finishImportTimingLog(log, 'cancelled', 0, 4_000);
  const summary = summariseImportTimings(log, 9_000);
  assert.equal(summary.waitingS, 3);
  assert.equal(photosPerMinute(summary), null);
  const busy = createImportTimingLog(1, 0, 'browser');
  markImportWaiting(busy, true, 0);
  finishImportTimingLog(busy, 'done', 1, 2_000);
  assert.equal(photosPerMinute(summariseImportTimings(busy, 0)), null, 'no working time, so no rate rather than a division by nothing');
});

test('a quick import still has a rate: it is worked out from milliseconds, not from a rounded 0.0 s', () => {
  const log = createImportTimingLog(3, 1000, 'browser');
  finishImportTimingLog(log, 'done', 3, 1040);
  const summary = summariseImportTimings(log, 2000);
  assert.equal(summary.elapsedS, 0);
  assert.equal(photosPerMinute(summary), 4500);
  const text = formatImportTimings(summary);
  assert.match(text, /^elapsed: 0\.04 s$/m);
  assert.match(text, /^photos per minute: 4500\.0$/m);
});

