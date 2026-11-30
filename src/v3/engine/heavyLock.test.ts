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
