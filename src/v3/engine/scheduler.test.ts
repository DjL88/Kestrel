import assert from 'node:assert/strict';
import test from 'node:test';
import { backgroundMayStart, dragAt, DRAG_PAUSE_MS, exportLaneFor, FOCUS_YIELD_MAX_MS, idleDrag, LaneQueue, laneFor, prefetchOrder, yieldToDetail, yieldToFocus } from './scheduler';

test('a render is never served behind an analyse or an export, and an export goes before the pick queue\'s analyses', () => {
  const q = new LaneQueue<string>();
  q.push('export-1', 'export', 'a', 0);
  q.push('analyse-b', 'analyse', 'b', 1);
  q.push('proxy-a', 'proxy', 'a', 2);
  q.push('render-a', 'render', 'a', 3);
  q.push('encode-c', 'encode', 'c', 4);
  q.push('tile-a', 'tile', 'a', 5);
  assert.deepEqual(q.order(), ['render', 'tile', 'proxy', 'encode', 'export', 'analyse']);
  assert.equal(q.next()?.job, 'render-a');
  assert.equal(q.next()?.job, 'tile-a');
  assert.equal(q.next()?.job, 'proxy-a');
  assert.equal(q.next()?.job, 'encode-c');
  assert.equal(q.next()?.job, 'export-1');
  assert.equal(q.next()?.job, 'analyse-b');
  assert.equal(q.next(), null);
});

test('an adopted working copy is served before the render that needs it', () => {
  const q = new LaneQueue<string>();
  q.push('render-a', 'render', 'a', 0);
  q.push('adopt-a', 'adopt', 'a', 1);
  assert.equal(q.next()?.job, 'adopt-a');
  assert.equal(q.next()?.job, 'render-a');
});

test('the newest render for a photo replaces the older one still waiting, and its stale JPEG encode', () => {
  const q = new LaneQueue<string>();
  q.push('render-a1', 'render', 'a', 0);
  q.push('encode-a1', 'encode', 'a', 1);
  q.push('render-b1', 'render', 'b', 2);
  const dropped = q.push('render-a2', 'render', 'a', 3);
  assert.deepEqual(dropped.sort(), ['encode-a1', 'render-a1']);
  assert.equal(q.size, 2);
  assert.equal(q.next()?.job, 'render-b1', 'another photo keeps its place');
  assert.equal(q.next()?.job, 'render-a2');
});

test('analyses are not superseded: each pick is analysed once, in order', () => {
  const q = new LaneQueue<string>();
  assert.deepEqual(q.push('a1', 'analyse', 'a', 0), []);
  assert.deepEqual(q.push('a2', 'analyse', 'b', 1), []);
  assert.equal(q.next()?.job, 'a1');
  assert.equal(q.next()?.job, 'a2');
});

test('drop clears one photo or everything', () => {
  const q = new LaneQueue<string>();
  q.push('r-a', 'render', 'a', 0);
  q.push('p-a', 'proxy', 'a', 0);
  q.push('r-b', 'render', 'b', 0);
  assert.deepEqual(q.drop('a').sort(), ['p-a', 'r-a']);
  assert.deepEqual(q.drop(), ['r-b']);
  assert.equal(q.size, 0);
});

test('lanes: renders, tiles and proxies are foreground; picks are analysed in the background unless on screen', () => {
  assert.equal(laneFor('render', false), 'foreground');
  assert.equal(laneFor('tile', false), 'foreground');
  assert.equal(laneFor('proxy', false), 'foreground');
  assert.equal(laneFor('analyse', false), 'background');
  assert.equal(laneFor('analyse', true), 'foreground');
  assert.equal(laneFor('export', true), 'background');
});

test('background work pauses while a slider is held and for a second after', () => {
  let drag = idleDrag();
  assert.deepEqual(backgroundMayStart(drag, 0), { ok: true });
  drag = dragAt(drag, true, 100);
  assert.equal(backgroundMayStart(drag, 5000).ok, false);
  drag = dragAt(drag, false, 2000);
  const soon = backgroundMayStart(drag, 2400);
  assert.equal(soon.ok, false);
  assert.equal(soon.ok === false && soon.waitMs, DRAG_PAUSE_MS - 400);
  assert.deepEqual(backgroundMayStart(drag, 2000 + DRAG_PAUSE_MS), { ok: true });
  // A second "let go" without a press does not restart the pause.
  assert.equal(dragAt(drag, false, 9000).endedAt, 2000);
});

test('prefetch takes the nearest neighbours, never the photo on screen, never twice', () => {
  assert.deepEqual(prefetchOrder('b', ['c', 'a', 'b', 'c', 'd']), ['c', 'a']);
  assert.deepEqual(prefetchOrder(null, ['x'], 3), ['x']);
});

test('the batch auto edit yields to the photo on screen while it is being prepared or redrawn, never for ever', () => {
  assert.equal(yieldToFocus(null, 0), false, 'nothing on screen: the batch goes on');
  assert.equal(yieldToFocus({ status: 'developing' }, 0), true);
  assert.equal(yieldToFocus({ status: 'editing' }, 100), true);
  assert.equal(yieldToFocus({ status: 'ready', renderState: 'refining', afterUrl: 'blob:x' }, 100), true, 'a change on its way');
  assert.equal(yieldToFocus({ status: 'ready', renderState: 'preview', afterUrl: 'blob:x' }, 100), true);
  assert.equal(yieldToFocus({ status: 'ready', renderState: 'exact', afterUrl: 'blob:x' }, 100), false, 'drawn exactly: the batch goes on');
  assert.equal(yieldToFocus({ status: 'none', renderState: 'preview', afterUrl: null }, 100), false, 'a photo not opened yet does not hold it');
  assert.equal(yieldToFocus({ status: 'developing' }, FOCUS_YIELD_MAX_MS), false, 'bounded: a render that never lands cannot stop the batch');
});

test('an export file goes to the idle lane when the background lane is still editing picks', () => {
  // Nothing running: exports keep to the background lane.
  assert.equal(exportLaneFor([], []), 'background');
  // The pick queue's edit is running in the background lane and nothing is being drawn: the idle foreground lane.
  assert.equal(exportLaneFor([], ['analyse']), 'foreground');
  // A finished pick's working copy being handed over is a few milliseconds: still idle.
  assert.equal(exportLaneFor(['adopt'], ['analyse']), 'foreground');
  // The photo on screen is being drawn: its renders were posted first and run first; the file never waits for analyses.
  assert.equal(exportLaneFor(['render'], ['analyse']), 'foreground');
  // Only exports in the background lane: keep to it (exports run in the order asked).
  assert.equal(exportLaneFor(['adopt', 'tile'], ['export']), 'background');
  // The foreground is running long work of its own (100% stage, an editNow analyse): the background lane.
  assert.equal(exportLaneFor(['detail-open'], ['analyse']), 'background');
  assert.equal(exportLaneFor(['analyse'], ['analyse']), 'background');
});

test('an export queued behind N background analyses starts within one slot release', async () => {
  // The lane: whatever N, never the lane holding the analyses while the foreground only draws the photo on screen.
  for (const n of [1, 4, 16]) {
    assert.equal(exportLaneFor(['render', 'tile'], Array(n).fill('analyse')), 'foreground', `N=${n}`);
  }
  // The full-size slot: one running background edit, N background edits waiting, then an export file asks.
  const { createHeavyLock, HEAVY } = await import('./heavyLock');
  const lock = createHeavyLock(1);
  const log: string[] = [];
  let finishFirst!: () => void;
  const first = lock.run(HEAVY.backgroundEdit, () => { log.push('bg0'); return new Promise<void>((r) => { finishFirst = r; }); });
  const n = 8;
  const rest = Array.from({ length: n }, (_, i) => lock.run(HEAVY.backgroundEdit, async () => { log.push(`bg${i + 1}`); }));
  const exported = lock.run(HEAVY.exportFile, async () => { log.push('export'); });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(log, ['bg0']);
  finishFirst();
  await exported;
  assert.deepEqual(log.slice(0, 2), ['bg0', 'export'], 'the export takes the first slot released, ahead of all N waiting analyses');
  await Promise.all([first, ...rest]);
});

test('background picks can run beside ready detail only with a measured spare-slot budget', () => {
  for (const slots of [1, 2, 4]) {
    assert.equal(yieldToDetail(false, undefined, slots), false);
    assert.equal(yieldToDetail(true, undefined, slots), true, 'new detail request has priority');
    assert.equal(yieldToDetail(true, 'waiting', slots), true);
    assert.equal(yieldToDetail(true, 'making', slots), true);
    assert.equal(yieldToDetail(true, 'failed', slots), false, 'failed detail cannot stall the batch');
    assert.equal(yieldToDetail(true, 'ready', slots), slots === 1);
  }
});
