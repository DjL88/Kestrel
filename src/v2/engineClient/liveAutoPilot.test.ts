import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaskStore } from '../../core/taskStore';
import { createEngineScheduler } from '../../core/engineScheduler';
import { onScreenNow } from '../../core/liveAutoQueue';
import type { CullingState, PhotoFrame } from '../../core/types';
import { v2Text } from '../../i18n/areas/v2';
import type { AutoEditOutcome } from './autoEditPhoto';
import { createLiveAutoPilot } from './liveAutoPilot';

const pause = (ms = 1) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean, reason: string, tries = 2000) {
  for (let i = 0; i < tries; i++) { if (check()) return; await pause(); }
  assert.fail(`Timed out: ${reason}`);
}
const photo = (n: number, extra: Partial<PhotoFrame> = {}): PhotoFrame =>
  ({ id: `imp-${n}`, stableKey: `key-${n}`, filename: `P_${n}.jpg`, sequenceIndex: n, decision: 'unreviewed', exif: {}, ...extra }) as unknown as PhotoFrame;

/** A workspace with one open project, a real scheduler (one heavy slot, as in a browser) and a pretend clock. */
function workspace(options: { checkMs?: number; outcome?: (id: string) => AutoEditOutcome; during?: (id: string) => void; pendingOriginal?: (frame: PhotoFrame) => boolean } = {}) {
  const store = createTaskStore();
  const scheduler = createEngineScheduler({ taskStore: store, limits: { cpu: 1, gpu: 1, io: 1 }, watchdogMs: 0 });
  let clock = 0;
  const state = { shoot: { id: 'p1' }, frames: [] as PhotoFrame[], selectedFrameId: null as string | null } as unknown as CullingState;
  const order: string[] = [];
  const notices: string[] = [];
  let mode = 'autopilot';
  /** The photos selected in the strip besides the one on the canvas. */
  const selection: string[] = [];
  const pilot = createLiveAutoPilot({
    submit: (definition) => scheduler.submit(definition),
    holdGroup: (key, onCancel) => scheduler.holdGroup(key, onCancel),
    state: () => state,
    hidden: () => false,
    pendingOriginal: options.pendingOriginal,
    // The canvas photo when one is chosen (onScreenNow would also take the first photo), and the selection when asked.
    onScreen: (current, id, withSelection) => (current.selectedFrameId != null && onScreenNow(current, id)) || (withSelection && selection.includes(id)),
    allowed: () => mode === 'autopilot',
    editPhoto: async (_project, id, ctx) => {
      order.push(`auto:${id}`);
      options.during?.(id);
      clock += options.checkMs ?? 5_000;
      await pause();
      ctx.checkCancelled();
      const outcome = options.outcome?.(id) ?? 'edited';
      if (outcome === 'edited') state.frames = state.frames.map((frame) => (frame.id === id ? { ...frame, edit: {} as never } : frame));
      return outcome;
    },
    notice: (text) => notices.push(text),
    now: () => clock,
  });
  /** An import of `groups` groups of `size` photos, each group holding the slot for `groupMs`, as importPhotos does. */
  const importPhotos = async (groups: number, size: number, groupMs = 1_000, first = 1) => {
    const ticket = await scheduler.submit({
      title: 'Import', kind: 'import', resource: 'cpu', priority: 11, snapshot: undefined,
      items: Array.from({ length: groups }, (_, g) => g), itemId: (g) => String(g), itemLabel: (g) => `group ${g}`,
      runItem: pilot.timeImport('p1', async (g: number) => {
        order.push(`import:${g}`);
        clock += groupMs;
        await pause();
        const frames = Array.from({ length: size }, (_, k) => photo(first + g * size + k));
        state.frames = [...state.frames, ...frames];
        pilot.feed('p1', frames.map((frame) => frame.stableKey));
      }),
    });
    const outcome = await ticket.finished;
    pilot.importEnded('p1');
    return outcome;
  };
  const rows = () => store.list().filter((task) => task.title === v2Text.flight.batchTitle);
  return { store, scheduler, state, order, notices, pilot, importPhotos, selection, rows, setMode: (next: string) => { mode = next; } };
}

test('during an import the first photo takes one slot between groups, then the import keeps the processor until the share allows another', async () => {
  const w = workspace({ checkMs: 5_000 });
  await w.importPhotos(10, 6, 1_000);
  const during = w.order.slice(0, w.order.indexOf('import:9') + 1);
  // Fed after group 0; it runs at the next boundary, before group 1, above the import (11) and below the person's work.
  assert.deepEqual(during.slice(0, 3), ['import:0', 'auto:imp-1', 'import:1']);
  // 5 s of Auto against 10 s of import is 33%, well over 15%: no second photo while the import runs.
  assert.equal(during.filter((step) => step.startsWith('auto:')).length, 1, during.join(' '));
  // Once the import has ended the rest follow, best first, and one notice says what was done.
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.equal(w.order.filter((step) => step.startsWith('auto:')).length, 60);
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(60, 0, 0, 0)]);
});

test('a long import makes room for more than one photo, never more than its share', async () => {
  const w = workspace({ checkMs: 1_000 });
  await w.importPhotos(40, 6, 1_000);
  const during = w.order.slice(0, w.order.indexOf('import:39') + 1);
  const checks = during.filter((step) => step.startsWith('auto:')).length;
  // 40 s of import: at 15% that is 40 × 0.15 / 0.85 ≈ 7 one-second checks, plus the first that started without credit.
  assert.ok(checks >= 5 && checks <= 8, `checks during the import: ${checks}`);
  await until(() => w.notices.length > 0, 'the queue drained');
});

test('the whole queue is one row in Tasks once the import has ended', async () => {
  const w = workspace({ checkMs: 10 });
  w.pilot.importEnded('p1', []);
  w.state.frames = [photo(1), photo(2), photo(3), photo(4)];
  w.pilot.importEnded('p1', w.state.frames.map((frame) => frame.stableKey));
  await until(() => w.notices.length > 0, 'the queue drained');
  const rows = w.store.list().filter((task) => task.title === v2Text.flight.batchTitle);
  assert.equal(rows.length, 1, rows.map((row) => `${row.state} ${row.done}/${row.total}`).join(', '));
  assert.equal(rows[0].total, 4);
});

test('the photo on screen is never edited by the queue; one opened while it was checked is left to the person', async () => {
  // While photo 2 is checked the person opens it: the write is refused there (the real editPhoto re-checks and says
  // 'deferred'), so it goes back in the queue, and photo 1, no longer on screen, is checked instead.
  let w!: ReturnType<typeof workspace>;
  w = workspace({ checkMs: 10, outcome: (id) => {
    if (id !== 'imp-2') return 'edited';
    w.state.selectedFrameId = 'imp-2';
    return 'deferred';
  } });
  w.state.frames = [photo(1), photo(2), photo(3)];
  w.state.selectedFrameId = 'imp-1';
  w.pilot.importEnded('p1', ['key-1', 'key-2', 'key-3']);
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.deepEqual([...w.order], ['auto:imp-2', 'auto:imp-1', 'auto:imp-3']);
  assert.equal(w.state.frames.find((frame) => frame.id === 'imp-2')?.edit, undefined, 'the photo on screen kept no queue edit');
  // Still on the canvas when the queue is done: it was not edited, and the summary counts it as left alone.
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(2, 1, 0, 0)], 'the photo left on screen is counted, never dropped');
});

test('a photo judged and left alone is not checked again just because the person opened it meanwhile', async () => {
  let w!: ReturnType<typeof workspace>;
  w = workspace({ checkMs: 10, outcome: (id) => {
    if (id !== 'imp-2') return 'edited';
    w.state.selectedFrameId = 'imp-2';
    return 'left';
  } });
  w.state.frames = [photo(1), photo(2), photo(3)];
  w.state.selectedFrameId = 'imp-1';
  w.pilot.importEnded('p1', ['key-1', 'key-2', 'key-3']);
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.deepEqual([...w.order], ['auto:imp-2', 'auto:imp-1', 'auto:imp-3'], 'photo 2 is checked once');
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(2, 1, 0, 0)]);
});

test('the selection is left alone while importing; once the import has ended only the canvas photo is', async () => {
  const w = workspace({ checkMs: 10 });
  w.state.frames = [photo(1), photo(2), photo(3)];
  w.state.selectedFrameId = 'imp-1';
  w.selection.push('imp-1', 'imp-2');
  // Importing: photo 1 is on the canvas and photo 2 is selected (the person may be culling it), so photo 3 goes first.
  w.pilot.feed('p1', ['key-1', 'key-2', 'key-3']);
  await until(() => w.order.length === 1 && w.state.frames[2].edit !== undefined, 'photo 3 was edited');
  await pause(20);
  assert.deepEqual(w.order, ['auto:imp-3'], 'nothing selected was touched while importing (and the share waits)');
  // The import ends: the selected photo is edited, as the batch after an import does; the canvas photo never is.
  w.pilot.importEnded('p1');
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.deepEqual(w.order, ['auto:imp-3', 'auto:imp-2']);
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(2, 1, 0, 0)], 'the canvas photo is counted as left alone');
});

test('switching to Solo when the queue has caught up during an import still says how many it edited', async () => {
  const w = workspace({ checkMs: 10 });
  w.state.frames = [photo(1)];
  w.pilot.feed('p1', ['key-1']);
  await until(() => w.state.frames[0].edit !== undefined, 'photo 1 was edited');
  await pause(5);
  // Nothing in flight and nothing waiting: the import has not sent its next group yet.
  w.setMode('solo');
  assert.equal(w.pilot.stop(), 1);
  assert.deepEqual(w.notices, [], 'the workspace says it, once');
});

test('switching away from Auto-pilot stops the queue at once and says how many were edited', async () => {
  const w = workspace({ checkMs: 10 });
  w.state.frames = [photo(1), photo(2), photo(3)];
  w.pilot.importEnded('p1', ['key-1', 'key-2', 'key-3']);
  await until(() => w.order.length >= 1, 'one started');
  w.setMode('solo');
  const edited = w.pilot.stop();
  assert.notEqual(edited, null);
  await pause(30);
  assert.ok(w.order.length <= 1, w.order.join(' '));
  assert.deepEqual(w.notices, [], 'the workspace says it, once (Solo, Co-pilot or leaving the project)');
  assert.equal(w.pilot.stop(), null, 'nothing running any more');
});

test('Cancel on the Tasks row during an import stays: later groups and the end of the import edit nothing more', async () => {
  let w!: ReturnType<typeof workspace>;
  let cancelledRow = false;
  w = workspace({ checkMs: 5_000, during: () => {
    if (cancelledRow) return;
    cancelledRow = true;
    const row = w.rows()[0];
    assert.equal(w.store.cancel(row.id), true);
  } });
  await w.importPhotos(10, 6, 1_000);
  w.pilot.importEnded('p1', w.state.frames.map((frame) => frame.stableKey));
  await pause(50);
  assert.deepEqual(w.order.filter((step) => step.startsWith('auto:')), ['auto:imp-1'], 'only the photo running when it was cancelled');
  assert.equal(w.state.frames.filter((frame) => frame.edit !== undefined).length, 0, 'and that one was not edited');
  assert.deepEqual(w.notices, [v2Text.flight.batchStopped(0)], 'one notice, and it is true');
  assert.equal(w.pilot.stop(), null);
  // The next import may use Auto-pilot again.
  w.pilot.importStarted('p1');
  await w.importPhotos(1, 2, 1_000, 61);
  await until(() => w.notices.length > 1, 'the next import was edited');
  assert.deepEqual(w.order.filter((step) => step.startsWith('auto:')).slice(1), ['auto:imp-61', 'auto:imp-62']);
});

test('during an import the queue keeps one Tasks row, also while it waits for its share', async () => {
  const w = workspace({ checkMs: 1_000 });
  await w.importPhotos(40, 6, 1_000);
  await until(() => w.notices.length > 0, 'the queue drained');
  const rows = w.rows();
  assert.equal(rows.length, 1, rows.map((row) => `${row.state} ${row.done}/${row.total}`).join(', '));
  assert.equal(rows[0].total, 240);
  assert.equal(rows[0].state, 'done');
});

test('Pause on the row holds the next photo, even when only one is running; Resume carries on', async () => {
  let w!: ReturnType<typeof workspace>;
  let paused = false;
  w = workspace({ checkMs: 10, during: () => {
    if (paused) return;
    paused = true;
    assert.equal(w.scheduler.pause(w.rows()[0].id), true);
  } });
  w.state.frames = [photo(1), photo(2), photo(3)];
  w.pilot.importEnded('p1', ['key-1', 'key-2', 'key-3']);
  await until(() => w.rows()[0]?.state === 'paused', 'the row says paused');
  await pause(30);
  assert.equal(w.order.length, 1, w.order.join(' '));
  assert.equal(w.scheduler.resume(w.rows()[0].id), true);
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.equal(w.order.length, 3);
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(3, 0, 0, 0)]);
});

test('the end of an import into a project the person has left starts nothing there', async () => {
  const w = workspace({ checkMs: 10 });
  w.state.frames = [photo(1)];
  (w.state.shoot as { id: string }).id = 'p2';
  w.pilot.importEnded('p1', ['key-1']);
  await pause(20);
  assert.deepEqual(w.order, []);
  assert.equal(w.pilot.stop(), null, 'so switching that open project to Solo says nothing');
});

test('Cancel on the Tasks row stops the queue and says so', async () => {
  const w = workspace({ checkMs: 10 });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  // Something else holds the one slot, so the queue's photo waits in its row.
  void w.scheduler.submit({ title: 'Develop', kind: 'raw', resource: 'cpu', snapshot: undefined, items: [1], itemId: () => '1', itemLabel: () => 'one', runItem: async () => { await held; } });
  w.state.frames = [photo(1), photo(2)];
  w.pilot.importEnded('p1', ['key-1', 'key-2']);
  await until(() => w.store.list().some((task) => task.title === v2Text.flight.batchTitle), 'the row is shown');
  const row = w.store.list().find((task) => task.title === v2Text.flight.batchTitle)!;
  assert.equal(w.store.cancel(row.id), true);
  release();
  await until(() => w.notices.length > 0, 'it said it stopped');
  assert.deepEqual(w.notices, [v2Text.flight.batchStopped(0)]);
  await pause(20);
  assert.deepEqual(w.order, []);
});

test('a photo left alone or edited elsewhere is counted once, never edited', async () => {
  const w = workspace({ checkMs: 10, outcome: (id) => (id === 'imp-2' ? 'left' : 'edited') });
  w.state.frames = [photo(1), photo(2), photo(3, { exif: { editStatus: { kind: 'edited-elsewhere' } } as never })];
  w.pilot.importEnded('p1', ['key-1', 'key-2', 'key-3']);
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.deepEqual(w.order.sort(), ['auto:imp-1', 'auto:imp-2']);
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(1, 1, 1, 0)]);
});

test('photos committed at the very end of the import are still edited when they reach the project a moment later', async () => {
  const w = workspace({ checkMs: 10 });
  w.state.frames = [photo(1)];
  w.pilot.importEnded('p1', ['key-1', 'key-2']);
  setTimeout(() => { w.state.frames = [...w.state.frames, photo(2)]; w.pilot.kick(); }, 300);
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.deepEqual(w.order.sort(), ['auto:imp-1', 'auto:imp-2']);
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(2, 0, 0, 0)]);
});

test('Quick add: a photo whose original is still being checked waits while the import runs, and is edited after it', async () => {
  const w = workspace({ checkMs: 10, pendingOriginal: (frame) => frame.id === 'imp-1' });
  w.state.frames = [photo(1), photo(2)];
  // Importing: photo 1 is first in order but still being checked, so the queue takes photo 2 and leaves photo 1 waiting
  // (never an extra whole-file read, or a held processor slot, in the middle of the import).
  w.pilot.feed('p1', ['key-1', 'key-2']);
  await until(() => w.order.length === 1, 'one photo checked while importing');
  await pause(20);
  assert.deepEqual(w.order, ['auto:imp-2']);
  // The import ends: photo 1 now goes too (autoEditPhoto proves its original first), and both are counted as edited.
  w.pilot.importEnded('p1');
  await until(() => w.notices.length > 0, 'the queue drained');
  assert.deepEqual(w.order, ['auto:imp-2', 'auto:imp-1']);
  assert.deepEqual(w.notices, [v2Text.flight.batchDone(2, 0, 0, 0)]);
});

