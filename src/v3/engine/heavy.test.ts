import assert from 'node:assert/strict';
import test from 'node:test';
import { developTimeoutMs, HeavyLock, rankOf } from './heavy';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the person looking closely goes first: detail > export > editing your best > made ahead, first come first served within a class', async () => {
  const lock = new HeavyLock();
  const order: string[] = [];
  const first = lock.hold('edit');
  const release = await first.granted;
  assert.equal(lock.running, 'edit');
  const ran = (name: string) => async () => { order.push(name); await tick(); };
  const all = Promise.all([
    lock.run('prepare', ran('prepare')),
    lock.run('edit', ran('edit 2')),
    lock.run('edit', ran('edit 3')),
    lock.run('export', ran('export')),
    lock.run('detail', ran('detail')),
  ]);
  await tick();
  assert.equal(lock.firstWaiting, 'detail');
  assert.equal(lock.isWaiting('edit'), true);
  release();
  await all;
  assert.deepEqual(order, ['detail', 'export', 'edit 2', 'edit 3', 'prepare']);
  assert.equal(lock.running, null);
});

test('work already running is never cut short by the lock: detail waits for it, then goes before everything queued', async () => {
  const lock = new HeavyLock();
  const order: string[] = [];
  let finishEdit!: () => void;
  const edit = lock.run('edit', () => new Promise<void>((resolve) => { finishEdit = () => { order.push('edit'); resolve(); }; }));
  await tick();
  const queued = lock.run('edit', async () => { order.push('edit 2'); });
  const detail = lock.run('detail', async () => { order.push('detail'); });
  await tick();
  assert.deepEqual(order, []);
  finishEdit();
  await Promise.all([edit, queued, detail]);
  assert.deepEqual(order, ['edit', 'detail', 'edit 2']);
});

test('a hold made ahead can be raised when the person zooms in, and cancelled when they leave', async () => {
  const lock = new HeavyLock();
  const busy = await lock.hold('export').granted;
  const ahead = lock.hold('prepare');
  const edit = lock.hold('edit');
  ahead.raise('detail');
  const dropped = lock.hold('prepare');
  dropped.cancel();
  busy();
  const release = await ahead.granted;
  assert.equal(lock.running, 'detail', 'the raised hold went before the edit');
  assert.equal(lock.isWaiting('prepare'), false, 'a cancelled hold left the line');
  release();
  (await edit.granted)();
  assert.equal(lock.running, null);
});

test('a failing job lets the lock go', async () => {
  const lock = new HeavyLock();
  await assert.rejects(lock.run('export', async () => { throw new Error('msgExportFailed'); }), /msgExportFailed/);
  assert.equal(lock.running, null);
  assert.equal(await lock.run('edit', async () => 'next'), 'next');
});

test('the lock says when it changes, so waiting words can follow it', async () => {
  let changes = 0;
  const lock = new HeavyLock(() => { changes += 1; });
  await lock.run('edit', async () => undefined);
  assert.ok(changes >= 2);
});

test('ranks put detail first and work made ahead last', () => {
  assert.ok(rankOf('detail') < rankOf('export') && rankOf('export') < rankOf('edit') && rankOf('edit') < rankOf('prepare'));
});

test('develop limits: native 2 minutes; WebAssembly 4 minutes up to 40 MB, longer for larger files, at most 10 minutes', () => {
  assert.equal(developTimeoutMs(60 * 1024 * 1024, true), 120_000);
  assert.equal(developTimeoutMs(25 * 1024 * 1024, false), 240_000);
  assert.equal(developTimeoutMs(60 * 1024 * 1024, false), 360_000, 'a 60 MB Z 8 lossless NEF gets 6 minutes, not 4');
  assert.equal(developTimeoutMs(500 * 1024 * 1024, false), 600_000);
  assert.equal(developTimeoutMs(Number.NaN, false), 240_000);
});
