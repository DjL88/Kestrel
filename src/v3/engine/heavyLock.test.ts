import assert from 'node:assert/strict';
import test from 'node:test';
import { createHeavyLock, HEAVY } from './heavyLock';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A job the test finishes by hand, recording when it started. */
const gate = (log: string[], name: string) => {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  return { work: () => { log.push(name); return done; }, finish, fail };
};

test('waiters are served by class, not arrival: detail, then export, then background edit', async () => {
  const lock = createHeavyLock();
  const log: string[] = [];
  const running = gate(log, 'running');
  const first = lock.run(HEAVY.backgroundEdit, running.work);
  await tick();
  const exp = gate(log, 'export');
  const bg = gate(log, 'background');
  const det = gate(log, 'detail');
  const results = [
    lock.run(HEAVY.exportFile, exp.work),
    lock.run(HEAVY.backgroundEdit, bg.work),
    lock.run(HEAVY.detail, det.work),
  ];
  await tick();
  assert.deepEqual(log, ['running'], 'a running job is never pre-empted');
  assert.equal(lock.waiting(), 3);
  running.finish(); await first; await tick();
  assert.deepEqual(log, ['running', 'detail']);
  det.finish(); await tick(); await tick();
  assert.deepEqual(log, ['running', 'detail', 'export']);
  exp.finish(); await tick(); await tick();
  assert.deepEqual(log, ['running', 'detail', 'export', 'background']);
  bg.finish();
  await Promise.all(results);
  assert.equal(lock.busy(), false);
});

test('within one class, first come first served', async () => {
  const lock = createHeavyLock();
  const log: string[] = [];
  const running = gate(log, 'running');
  void lock.run(HEAVY.sensorMeasure, running.work);
  await tick();
  const jobs = ['a', 'b', 'c'].map((name) => gate(log, name));
  const done = jobs.map((job) => lock.run(HEAVY.focusedEdit, job.work));
  running.finish();
  for (const job of jobs) { await tick(); await tick(); job.finish(); }
  await Promise.all(done);
  assert.deepEqual(log, ['running', 'a', 'b', 'c']);
});

test('the full order: detail, focused edit, export file, background edit, sensor measure', async () => {
  const lock = createHeavyLock();
  const log: string[] = [];
  const running = gate(log, 'running');
  void lock.run(HEAVY.exportFile, running.work);
  await tick();
  const order = [
    ['measure', HEAVY.sensorMeasure], ['background', HEAVY.backgroundEdit], ['export', HEAVY.exportFile],
    ['focused', HEAVY.focusedEdit], ['detail', HEAVY.detail],
  ] as const;
  const done = order.map(([name, cls]) => lock.run(cls, () => { log.push(name); return Promise.resolve(); }));
  running.finish();
  await Promise.all(done);
  assert.deepEqual(log, ['running', 'detail', 'focused', 'export', 'background', 'measure']);
});

test('a throwing job releases the slot, and its caller sees the error', async () => {
  const lock = createHeavyLock();
  const log: string[] = [];
  const bad = gate(log, 'bad');
  const failed = lock.run(HEAVY.exportFile, bad.work);
  const next = lock.run(HEAVY.backgroundEdit, () => { log.push('next'); return Promise.resolve(7); });
  bad.fail(new Error('msgEditTimedOut'));
  await assert.rejects(failed, /msgEditTimedOut/);
  assert.equal(await next, 7);
  assert.deepEqual(log, ['bad', 'next']);
  // A job that throws before it returns a promise releases too.
  const sync = lock.run(HEAVY.detail, () => { throw new Error('sync'); });
  await assert.rejects(sync, /sync/);
  assert.equal(await lock.run(HEAVY.detail, async () => 'ok'), 'ok');
  assert.equal(lock.busy(), false);
});

test('a hold keeps the slot until released, and a second release does nothing', async () => {
  const lock = createHeavyLock();
  const log: string[] = [];
  const release = await lock.hold(HEAVY.detail);
  assert.equal(lock.busy(), true);
  const after = lock.run(HEAVY.focusedEdit, async () => { log.push('edit'); });
  const later = lock.run(HEAVY.backgroundEdit, async () => { log.push('background'); });
  await tick(); await tick();
  assert.deepEqual(log, [], 'nothing runs while the 100% view holds the slot');
  release();
  release();
  await Promise.all([after, later]);
  assert.deepEqual(log, ['edit', 'background']);
  assert.equal(lock.busy(), false);
});

test('a hold waits its turn by class like any job', async () => {
  const lock = createHeavyLock();
  const log: string[] = [];
  const running = gate(log, 'running');
  void lock.run(HEAVY.exportFile, running.work);
  await tick();
  const bg = lock.run(HEAVY.backgroundEdit, async () => { log.push('background'); });
  const held = lock.hold(HEAVY.detail).then((release) => { log.push('detail'); return release; });
  running.finish();
  const release = await held;
  await tick();
  assert.deepEqual(log, ['running', 'detail']);
  release();
  await bg;
  assert.deepEqual(log, ['running', 'detail', 'background']);
});

test('a waiter whose class is a getter is ranked by its class at grant time, not when it asked', async () => {
  for (const urgent of [false, true]) {
    const lock = createHeavyLock();
    const log: string[] = [];
    const running = gate(log, 'running');
    void lock.run(HEAVY.exportFile, running.work);
    await tick();
    // The edit pump asks as a background edit, and a later export file asks too...
    let onScreen = false;
    const pump = lock.run(() => (onScreen ? HEAVY.focusedEdit : HEAVY.backgroundEdit), async () => { log.push('pump'); });
    const exp = lock.run(HEAVY.exportFile, async () => { log.push('export'); });
    // ...then, in the second round, the photo on screen joins the pump's queue while it waits.
    onScreen = urgent;
    running.finish();
    await Promise.all([pump, exp]);
    assert.deepEqual(log, urgent ? ['running', 'pump', 'export'] : ['running', 'export', 'pump']);
  }
});

test('with three slots, three jobs run side by side; the photo on screen takes the first slot that comes free', async () => {
  const lock = createHeavyLock(3);
  const log: string[] = [];
  const exports = ['e1', 'e2', 'e3', 'e4'].map((name) => gate(log, name));
  const done = exports.map((job) => lock.run(HEAVY.exportFile, job.work));
  await tick();
  assert.deepEqual(log, ['e1', 'e2', 'e3']);
  assert.equal(lock.taken(), 3);
  const focus = gate(log, 'focus');
  const focusDone = lock.run(HEAVY.focusedEdit, focus.work);
  await tick();
  assert.equal(lock.waiting(), 2, 'never pre-empts: all three still run');
  exports[1].finish(); await tick(); await tick();
  assert.deepEqual(log, ['e1', 'e2', 'e3', 'focus'], 'the photo on screen goes before the fourth export file');
  focus.finish(); await focusDone; await tick();
  assert.deepEqual(log, ['e1', 'e2', 'e3', 'focus', 'e4']);
  for (const job of exports) job.finish();
  await Promise.all(done);
  assert.equal(lock.taken(), 0);
});

test('resize: growing starts waiters at once; shrinking stops nothing and takes effect as jobs finish', async () => {
  const lock = createHeavyLock(1);
  const log: string[] = [];
  const jobs = ['a', 'b', 'c', 'd'].map((name) => gate(log, name));
  const done = jobs.map((job) => lock.run(HEAVY.backgroundEdit, job.work));
  await tick();
  assert.deepEqual(log, ['a']);
  lock.resize(3);
  await tick();
  assert.deepEqual(log, ['a', 'b', 'c']);
  lock.resize(1);
  assert.equal(lock.taken(), 3, 'nothing stopped');
  jobs[0].finish(); await tick(); await tick();
  jobs[1].finish(); await tick(); await tick();
  assert.deepEqual(log, ['a', 'b', 'c'], 'd waits until only one runs... and then for that one');
  jobs[2].finish(); await tick(); await tick();
  assert.deepEqual(log, ['a', 'b', 'c', 'd']);
  jobs[3].finish();
  await Promise.all(done);
  assert.equal(lock.slots(), 1);
});

test('a slot count that is not a whole number of at least 1 counts as 1', () => {
  for (const bad of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(createHeavyLock(bad).slots(), 1);
  assert.equal(createHeavyLock(2.7).slots(), 2);
});

test('a reserved slot: the photo on screen never waits for a running background develop, and nothing else takes it', async () => {
  const lock = createHeavyLock(1);
  lock.reserve(1);
  const log: string[] = [];
  const background = gate(log, 'background');
  const a = lock.run(HEAVY.backgroundEdit, background.work);
  await tick();
  // Another background pick and an export file wait: the reserve is not theirs.
  const next = gate(log, 'next pick');
  const b = lock.run(HEAVY.backgroundEdit, next.work);
  const exportFile = gate(log, 'export');
  const c = lock.run(HEAVY.exportFile, exportFile.work);
  await tick();
  assert.deepEqual(log, ['background']);
  // The photo on screen starts at once beside the running pick.
  const focused = gate(log, 'focused');
  const d = lock.run(HEAVY.focusedEdit, focused.work);
  await tick();
  assert.deepEqual(log, ['background', 'focused']);
  assert.equal(lock.taken(), 2);
  // So does the 100% stage while the reserve is taken? No: one reserved slot, and it is in use.
  const detail = gate(log, 'detail');
  const e = lock.run(HEAVY.detail, detail.work);
  await tick();
  assert.deepEqual(log, ['background', 'focused']);
  // The pick finishes: its slot goes to the best waiter (100%), never two background jobs beyond the pool's own.
  background.finish();
  await a;
  await tick();
  assert.deepEqual(log, ['background', 'focused', 'detail']);
  focused.finish(); await d; await tick();
  // The focused edit's reserved slot is free again, but the export and the pick may not take it: the pool's slot is 100%'s.
  assert.deepEqual(log, ['background', 'focused', 'detail']);
  detail.finish(); await e; await tick();
  assert.deepEqual(log, ['background', 'focused', 'detail', 'export']);
  exportFile.finish(); await c; await tick();
  next.finish(); await b;
  assert.deepEqual(log, ['background', 'focused', 'detail', 'export', 'next pick']);
});

test('nudge: a waiter whose getter now says "the photo on screen" takes the reserved slot without waiting for a release', async () => {
  const lock = createHeavyLock(1);
  lock.reserve(1);
  const log: string[] = [];
  const running = gate(log, 'running');
  const first = lock.run(HEAVY.backgroundEdit, running.work);
  await tick();
  let onScreen = false;
  const pump = gate(log, 'pump');
  const second = lock.run(() => (onScreen ? HEAVY.focusedEdit : HEAVY.backgroundEdit), pump.work);
  await tick();
  assert.deepEqual(log, ['running']);
  onScreen = true;
  lock.nudge();
  await tick();
  assert.deepEqual(log, ['running', 'pump']);
  running.finish(); pump.finish();
  await Promise.all([first, second]);
});

test('no reserve (0, the default): exactly as before, one at a time', async () => {
  const lock = createHeavyLock(1);
  const log: string[] = [];
  const running = gate(log, 'background');
  const a = lock.run(HEAVY.backgroundEdit, running.work);
  await tick();
  const focused = gate(log, 'focused');
  const b = lock.run(HEAVY.focusedEdit, focused.work);
  lock.nudge();
  await tick();
  assert.deepEqual(log, ['background']);
  running.finish(); await a; await tick();
  assert.deepEqual(log, ['background', 'focused']);
  focused.finish(); await b;
});
