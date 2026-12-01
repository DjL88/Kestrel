import assert from 'node:assert/strict';
import test from 'node:test';
import { jobsBetween, memoryCell, percentile, sumMb, summariseCull, summariseDrag } from './bench-v3-measures.mjs';

test('percentile: nearest rank, ignores non-numbers, null for none', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
  assert.equal(percentile([5, 1, 3, 2, 4], 90), 5);
  assert.equal(percentile([7], 0), 7);
  assert.equal(percentile([NaN, null, undefined], 50), null);
  assert.equal(percentile([], 90), null);
});

test('culling: a press whose picture never came is missing, not fast', () => {
  const s = summariseCull([{ ms: 40, view: 'loupe', source: 'thumb' }, { ms: 120, view: 'loupe', source: 'screen' }], 3);
  assert.equal(s.presses, 3);
  assert.equal(s.painted, 2);
  assert.equal(s.medianMs, 40);
  assert.equal(s.maxMs, 120);
  assert.deepEqual(s.views, { loupe: 2 });
  assert.deepEqual(s.sources, { thumb: 1, screen: 1 });
  assert.equal(summariseCull([], 2).medianMs, null);
});

test('jobs: only develop, exact, analyse and detail marks inside the window count', () => {
  const marks = [
    { name: 'v3:develop', at: 5 }, { name: 'v3:develop', at: 15 }, { name: 'v3:analyse', at: 20 }, { name: 'v3:model', at: 21 },
    { name: 'v3:tiles', at: 22 }, { name: 'v3:draft', at: 23 }, { name: 'v3:exact', at: 31 },
  ];
  assert.deepEqual(jobsBetween(marks, 10, 30), { develop: 1, exact: 0, analyse: 2, detail: 1 });
});

test('jobs: one started while held and finished after letting go counts; one finished before the drag does not', () => {
  const marks = [
    { name: 'v3:exact', at: 2400, detail: { ms: 600 } }, // asked at 1800, during the drag
    { name: 'v3:exact', at: 2400, detail: { ms: 300 } }, // asked at 2100, after letting go
    { name: 'v3:tiles', at: 5, detail: { ms: 50 } }, // finished before the drag
  ];
  assert.deepEqual(jobsBetween(marks, 10, 2000), { develop: 0, exact: 1, analyse: 0, detail: 0 });
});

test('slider drag: handling, frames, drafts, exact after release and whether a job ran', () => {
  const s = summariseDrag({
    events: [{ handling: 2 }, { handling: 4.04 }, { handling: 9 }],
    frames: 120, drafts: 30, marks: [{ name: 'v3:exact', at: 2500 }], from: 0, to: 2000, exactAt: 2350,
  });
  assert.equal(s.dragMs, 2000);
  assert.equal(s.inputEvents, 3);
  assert.equal(s.handlingP50Ms, 4);
  assert.equal(s.handlingMaxMs, 9);
  assert.equal(s.framesPerSecond, 60);
  assert.equal(s.pictureDrafts, 30);
  assert.equal(s.exactAfterReleaseMs, 350);
  assert.equal(s.anyJobDuringDrag, false, 'the exact render after release is not during the drag');
  const busy = summariseDrag({ events: [], frames: 0, drafts: 0, marks: [{ name: 'v3:develop', at: 100 }], from: 0, to: 2000, exactAt: null });
  assert.equal(busy.anyJobDuringDrag, true);
  assert.equal(busy.exactAfterReleaseMs, null);
  assert.equal(busy.handlingP90Ms, null);
});

test('memory: a cell says what was measured and how; bytes sum to MB', () => {
  assert.equal(memoryCell(null), '—');
  assert.equal(memoryCell({ uaSpecificMb: null, browserRssMb: 812, processes: 6, jsHeapMb: 95 }), 'browser RSS 812 MB over 6 processes, JS heap 95 MB');
  assert.equal(memoryCell({ uaSpecificMb: 140, browserRssMb: null, jsHeapMb: null }), 'page 140 MB (measureUserAgentSpecificMemory)');
  assert.equal(sumMb([500_000_000, 312_000_000, NaN, 0]), 812);
  assert.equal(sumMb([]), null);
});
