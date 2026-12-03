import assert from 'node:assert/strict';
import test from 'node:test';
import { DEVELOP_MB, INTERFACE_RESERVE_MB, MAX_PIPELINE_WORKERS, PipelineScheduler, planPool, type PipelineTask, type PoolPlan } from './pipelineScheduler';

/** A stub runner: every task waits until the test finishes it, so what is running at each moment can be checked. */
function stubs() {
  const open = new Map<string, { resolve: (v: string) => void; reject: (e: unknown) => void; signal: AbortSignal }>();
  const started: string[] = [];
  const name = (t: PipelineTask) => `${t.photo}:${t.stage}`;
  const run = (task: PipelineTask, signal: AbortSignal) => new Promise<string>((resolve, reject) => {
    started.push(name(task));
    open.set(name(task), { resolve, reject, signal });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const finish = async (key: string) => { open.get(key)!.resolve(key); open.delete(key); await tick(); };
  return { run, started, open, finish };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const light = (photo: string, stage: PipelineTask['stage'] = 'labels', modelKey: string | null = null, memoryMB = 100): PipelineTask =>
  ({ photo, stage, resource: 'light', memoryMB, modelKey });
const develop = (photo: string): PipelineTask => ({ photo, stage: 'develop', resource: 'develop', memoryMB: DEVELOP_MB });
const plan = (patch: Partial<PoolPlan> = {}): PoolPlan => ({ workers: 4, developSlots: 2, memoryBudgetMB: 8000, ...patch });

for (const lane of ['device', 'cloud'] as const) for (const action of ['replan', 'pause', 'cancel', 'close', 'prioritise'] as const) {
  test(`a ${lane} runner's synchronous ${action} is respected before another task starts`, async () => {
    const s = stubs();
    const pool = plan();
    const q = new PipelineScheduler(pool, (task, signal) => {
      const result = s.run(task, signal);
      if (task.photo === 'a') {
        if (action === 'replan') q.replan(pool);
        if (action === 'pause') q.pause(true);
        if (action === 'cancel') q.cancel('b');
        if (action === 'close') q.cancelAll(true);
        if (action === 'prioritise') q.setUrgency('c', 'screen');
      }
      return result;
    });
    q.pause(true);
    const results = ['a', 'b', 'c'].map((id) => q.enqueue({ ...light(id), lane }).catch((error) => error.name));
    q.pause(false);
    try {
      const expected = action === 'pause' || action === 'close' ? ['a:labels']
        : action === 'cancel' ? ['a:labels', 'c:labels']
        : action === 'prioritise' ? ['a:labels', 'c:labels', 'b:labels'] : ['a:labels', 'b:labels', 'c:labels'];
      assert.deepEqual(s.started, expected, 'never start an entry from an obsolete queue snapshot');
      assert.equal(q.running().length, expected.length, 'running count represents actual, unique calls');
      assert.equal(q.usedMemoryMB(), lane === 'device' ? expected.length * 100 : 0);
      if (action === 'pause') {
        q.pause(false);
        assert.deepEqual(s.started, ['a:labels', 'b:labels', 'c:labels'], 'resume admits the untouched waiting tasks');
      }
    } finally {
      q.cancelAll(true);
      await Promise.all(results);
      await tick();
    }
    assert.equal(q.pending(), 0);
    assert.equal(q.usedMemoryMB(), 0);
  });
}

test('a runner can enqueue the screen photo without a recursive admission or losing its priority', async () => {
  const s = stubs();
  const results: Promise<string>[] = [];
  const q = new PipelineScheduler(plan({ workers: 2 }), (task, signal) => {
    const result = s.run(task, signal);
    if (task.photo === 'a') {
      q.setUrgency('screen', 'screen');
      results.push(q.enqueue(light('screen')));
    }
    return result;
  });
  q.pause(true);
  results.push(q.enqueue(light('a')), q.enqueue(light('b')));
  q.pause(false);
  assert.deepEqual(s.started, ['a:labels', 'screen:labels']);
  await s.finish('screen:labels');
  assert.deepEqual(s.started, ['a:labels', 'screen:labels', 'b:labels']);
  await s.finish('a:labels');
  await s.finish('b:labels');
  assert.equal((await Promise.all(results)).length, 3);
  assert.equal(q.pending(), 0);
});

test('closing refuses new work enqueued by a running task\'s abort listener', async () => {
  const started: string[] = [];
  let replacement: Promise<unknown> | undefined;
  const q = new PipelineScheduler(plan(), (task, signal) => new Promise<string>((_resolve, reject) => {
    started.push(task.photo);
    signal.addEventListener('abort', () => {
      if (task.photo === 'a') replacement = q.enqueue(light('replacement')).catch((error) => error.name);
      reject(signal.reason);
    }, { once: true });
  }));
  const first = q.enqueue(light('a')).catch((error) => error.name);
  q.cancelAll(true);
  assert.equal(await first, 'AbortError');
  assert.equal(await replacement, 'AbortError');
  assert.deepEqual(started, ['a']);
  assert.equal(q.pending(), 0);
});

test('the pool follows the cores and the free memory, leaving a core and memory for the interface', () => {
  assert.deepEqual(planPool({ cores: 8, freeMemoryMB: 8192 }), { workers: 7, developSlots: 3, memoryBudgetMB: 8192 - INTERFACE_RESERVE_MB });
  // Little memory: one develop at a time however many cores.
  assert.equal(planPool({ cores: 16, freeMemoryMB: 1500 }).developSlots, 1);
  assert.equal(planPool({ cores: 64, freeMemoryMB: 64000 }).workers, MAX_PIPELINE_WORKERS);
  // deviceMemory is shared with the browser: half of it counts.
  assert.equal(planPool({ cores: 4, deviceMemoryGB: 8 }).memoryBudgetMB, 4096 - INTERFACE_RESERVE_MB);
  // Nothing known: a cautious single worker.
  const unknown = planPool();
  assert.equal(unknown.workers, 1);
  assert.equal(unknown.developSlots, 1);
  assert.ok(unknown.memoryBudgetMB >= 256);
});

test('the import lane of the core budget (src/core/v3LaneBudget.ts) sets the workers when given, within 1..MAX', () => {
  assert.equal(planPool({ cores: 16, workers: 4, freeMemoryMB: 16000 }).workers, 4);
  assert.equal(planPool({ cores: 16, workers: 0 }).workers, 1);
  assert.equal(planPool({ cores: 16, workers: 40 }).workers, MAX_PIPELINE_WORKERS);
  assert.equal(planPool({ cores: 16, workers: Number.NaN }).workers, MAX_PIPELINE_WORKERS);
  // Fewer workers also mean fewer develops at once (never more than half the workers, at least one).
  assert.equal(planPool({ cores: 16, workers: 2, freeMemoryMB: 16000 }).developSlots, 1);
});

test('measured zero free memory is pressure, not an unknown sample or the device capacity', () => {
  for (const deviceMemoryGB of [undefined, 64]) {
    for (const freeMemoryMB of [0, 0.5, INTERFACE_RESERVE_MB, INTERFACE_RESERVE_MB + 256]) {
      assert.deepEqual(planPool({ cores: 16, workers: 8, deviceMemoryGB, freeMemoryMB }),
        { workers: 8, developSlots: 1, memoryBudgetMB: 256 });
    }
  }
  // Missing or invalid measurements still use the existing conservative fallback.
  for (const freeMemoryMB of [undefined, -1, NaN, Infinity, -Infinity]) {
    assert.equal(planPool({ freeMemoryMB }).memoryBudgetMB, 2048 - INTERFACE_RESERVE_MB);
    assert.equal(planPool({ freeMemoryMB, deviceMemoryGB: 8 }).memoryBudgetMB, 4096 - INTERFACE_RESERVE_MB);
  }
});

test('memory pressure drains running work without cancelling it, then recovery admits the foreground first', async () => {
  const s = stubs();
  const resources = { cores: 16, workers: 4, deviceMemoryGB: 64 };
  const q = new PipelineScheduler(planPool({ ...resources, freeMemoryMB: 4096 }), s.run);
  const first = q.enqueue(develop('a'));
  const second = q.enqueue(develop('b'));
  const signals = [...s.open.values()].map((task) => task.signal);
  assert.equal(q.running().length, 2);

  q.replan(planPool({ ...resources, freeMemoryMB: 0 }));
  const background = q.enqueue(develop('rest'));
  q.setUrgency('shown', 'screen');
  const foreground = q.enqueue(develop('shown'));
  await s.finish('a:develop');
  assert.deepEqual(s.started, ['a:develop', 'b:develop'], 'no new allocation while the remaining develop exceeds the pressure budget');
  assert.ok(signals.every((signal) => !signal.aborted), 'pressure does not discard in-flight work');

  q.replan(planPool({ ...resources, freeMemoryMB: 4096 }));
  assert.deepEqual(s.started, ['a:develop', 'b:develop', 'shown:develop'], 'recovery does not need another enqueue or completion');
  await s.finish('b:develop');
  await s.finish('shown:develop');
  await s.finish('rest:develop');
  assert.deepEqual(await Promise.all([first, second, background, foreground]), ['a:develop', 'b:develop', 'rest:develop', 'shown:develop']);
  assert.equal(q.pending(), 0);
  assert.equal(q.usedMemoryMB(), 0);
});

test('known zero memory still permits one oversized task to make progress, never two together', async () => {
  const s = stubs();
  const q = new PipelineScheduler(planPool({ cores: 16, deviceMemoryGB: 64, freeMemoryMB: 0 }), s.run);
  const first = q.enqueue(light('a', 'labels', null, 300));
  const second = q.enqueue(light('b', 'labels', null, 300));
  assert.deepEqual(s.started, ['a:labels']);
  await s.finish('a:labels');
  assert.deepEqual(s.started, ['a:labels', 'b:labels']);
  await s.finish('b:labels');
  assert.deepEqual(await Promise.all([first, second]), ['a:labels', 'b:labels']);
  assert.equal(q.pending(), 0);
});

// Admission/queue-drain evidence only: these tasks do not decode pixels or measure native throughput/RAM.
for (const count of [500, 2000]) for (const slots of [1, 2, 4]) {
  test(`${count} synthetic tasks drain at ${slots} develop slot(s) within the measured memory budget`, async () => {
    const s = stubs();
    const pool = planPool({ cores: 16, freeMemoryMB: INTERFACE_RESERVE_MB + slots * DEVELOP_MB });
    const q = new PipelineScheduler(pool, s.run);
    q.pause(true);
    const results = Array.from({ length: count }, (_, index) => q.enqueue(develop(String(index))));
    q.pause(false);
    assert.equal(q.running().length, slots);
    while (q.pending()) {
      assert.equal(q.running().length, Math.min(slots, q.pending()));
      assert.ok(q.usedMemoryMB() <= pool.memoryBudgetMB);
      // Settle the current wave together; the next wave is admitted through the real completion path.
      for (const task of [...s.open.values()]) task.resolve('done');
      s.open.clear();
      await tick();
    }
    assert.equal((await Promise.all(results)).length, count);
    assert.equal(new Set(s.started).size, count, 'every task starts once');
    assert.equal(q.usedMemoryMB(), 0);
  });
}

test('pending counts waiting and running tasks, so the engine can tell the pipeline is busy without sorting', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 1 }), s.run);
  assert.equal(q.pending(), 0);
  void q.enqueue(light('a')).catch(() => undefined);
  void q.enqueue(light('b')).catch(() => undefined);
  assert.equal(q.pending(), 2);
  q.cancelAll();
  await tick();
  assert.equal(q.pending(), 0);
});

test('light model tasks run wide, but one session per model: two tasks for one model never run together', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan(), s.run);
  for (const p of ['a', 'b']) {
    void q.enqueue(light(p, 'labels', 'siglip')).catch(() => undefined);
    void q.enqueue(light(p, 'boxes', 'rfdetr')).catch(() => undefined);
  }
  await tick();
  assert.deepEqual(s.started.sort(), ['a:boxes', 'a:labels']);
  await s.finish('a:labels');
  assert.ok(s.started.includes('b:labels'));
});

test('RAW develops are capped by develop slots and by memory', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 6, developSlots: 2, memoryBudgetMB: 2500 }), s.run);
  for (const p of ['a', 'b', 'c']) void q.enqueue(develop(p)).catch(() => undefined);
  await tick();
  assert.equal(q.running().length, 2, 'two develop slots');
  assert.equal(q.usedMemoryMB(), 2 * DEVELOP_MB);
  // A light task still fits beside them; one that would break the memory budget waits.
  void q.enqueue(light('x', 'labels', 'm1', 300)).catch(() => undefined);
  void q.enqueue(light('y', 'species', 'm2', 1400)).catch(() => undefined);
  await tick();
  assert.ok(s.started.includes('x:labels'));
  assert.ok(!s.started.includes('y:species'), 'waits for memory');
  await s.finish('a:develop');
  assert.ok(s.started.includes('c:develop'));
});

test('a task larger than the whole budget still runs, alone, so it never waits for ever', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ memoryBudgetMB: 500 }), s.run);
  const done = q.enqueue(develop('big'));
  await tick();
  assert.deepEqual(s.started, ['big:develop']);
  await s.finish('big:develop');
  assert.equal(await done, 'big:develop');
});

test('the photo on screen jumps the queue, then exports, then picks, then the best, then the rest', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 1 }), s.run);
  void q.enqueue(light('blocker')).catch(() => undefined);
  await tick();
  for (const p of ['rest', 'best', 'pick', 'export', 'screen']) void q.enqueue(light(p, 'boxes', p)).catch(() => undefined);
  q.setUrgency('best', 'best');
  q.setUrgency('pick', 'pick');
  q.setUrgency('export', 'export');
  q.setUrgency('screen', 'screen');
  assert.deepEqual(q.queued().map((t) => t.photo), ['screen', 'export', 'pick', 'best', 'rest']);
  await s.finish('blocker:labels');
  assert.equal(s.started.at(-1), 'screen:boxes');
});

test('once the photo on screen waits for memory, nothing less urgent takes that memory', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 4, developSlots: 2, memoryBudgetMB: 1500 }), s.run);
  void q.enqueue(develop('other')).catch(() => undefined);
  await tick();
  q.setUrgency('shown', 'screen');
  void q.enqueue(develop('shown')).catch(() => undefined);
  void q.enqueue(light('rest', 'labels', 'm', 400)).catch(() => undefined);
  await tick();
  assert.ok(!s.started.includes('rest:labels'), 'the rest waits behind the photo on screen');
  await s.finish('other:develop');
  assert.ok(s.started.includes('shown:develop'));
});

test('cancelling a photo drops its waiting tasks and aborts its running ones; others carry on', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 1 }), s.run);
  const running = q.enqueue(light('a', 'boxes'));
  const waiting = q.enqueue(light('a', 'labels'));
  const other = q.enqueue(light('b', 'labels'));
  await tick();
  q.cancel('a');
  await assert.rejects(running, { name: 'AbortError' });
  await assert.rejects(waiting, { name: 'AbortError' });
  await tick();
  assert.deepEqual(s.started, ['a:boxes', 'b:labels']);
  await s.finish('b:labels');
  assert.equal(await other, 'b:labels');
});

test('pause holds new starts; cancelAll(close) refuses new work', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan(), s.run);
  q.pause(true);
  const held = q.enqueue(light('a'));
  await tick();
  assert.equal(s.started.length, 0);
  q.pause(false);
  await tick();
  assert.equal(s.started.length, 1);
  q.cancelAll(true);
  await assert.rejects(held, { name: 'AbortError' });
  await assert.rejects(q.enqueue(light('b')), { name: 'AbortError' });
});

test('a failing task rejects with its own error and frees its slot', async () => {
  const q = new PipelineScheduler(plan({ workers: 1 }), async (task) => { if (task.photo === 'bad') throw new Error('model failed'); return 'ok'; });
  await assert.rejects(q.enqueue(light('bad')), /model failed/);
  assert.equal(await q.enqueue(light('good')), 'ok');
});

test('a loaded model keeps its memory counted after its task ends, until it is released', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 4, developSlots: 1, memoryBudgetMB: 2500 }), s.run);
  const sam = (photo: string): PipelineTask => ({ ...light(photo, 'mask', 'sam21', 64), modelMB: 1600 });
  void q.enqueue(sam('a')).catch(() => undefined);
  await tick();
  assert.equal(q.usedMemoryMB(), 1600 + 64);
  await s.finish('a:mask');
  assert.equal(q.usedMemoryMB(), 1600, 'the session stays loaded (and counted) between photos');
  assert.deepEqual(q.loadedModels(), ['sam21']);
  // A second photo for the same model adds only its working memory.
  void q.enqueue(sam('b')).catch(() => undefined);
  await tick();
  assert.equal(q.usedMemoryMB(), 1600 + 64);
  // A 1 GB develop does not fit beside the loaded model in a 2.5 GB budget while another task runs.
  void q.enqueue(develop('c')).catch(() => undefined);
  await tick();
  assert.ok(!s.started.includes('c:develop'));
  await s.finish('b:mask');
  // Nothing runs now: the develop starts (a task never waits for ever), the loaded model still counted.
  assert.ok(s.started.includes('c:develop'));
  q.release('sam21');
  assert.equal(q.residentMB(), 0);
});

test('cancelling some stages of a photo stops only those; its other tasks carry on', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 2 }), s.run);
  const labels = q.enqueue(light('a', 'labels'));
  const developing = q.enqueue(develop('a'));
  await tick();
  q.cancel('a', ['develop', 'edit']);
  await assert.rejects(developing, { name: 'AbortError' });
  await s.finish('a:labels');
  assert.equal(await labels, 'a:labels');
});

test('cloud lane: model tasks the cloud runs go as wide as the service, hold no model session, and never block this device', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 2, memoryBudgetMB: 300 }), s.run);
  q.setCloudSlots(3);
  const cloud = (photo: string, stage: PipelineTask['stage'] = 'boxes'): PipelineTask => ({ ...light(photo, stage, null, 64), lane: 'cloud' });
  // Five photos of one model in the cloud, then two device tasks of that same model.
  for (const p of ['c1', 'c2', 'c3', 'c4', 'c5']) void q.enqueue(cloud(p)).catch(() => undefined);
  void q.enqueue(light('d1', 'boxes', 'rf', 200)).catch(() => undefined);
  void q.enqueue(light('d2', 'boxes', 'rf', 200)).catch(() => undefined);
  await tick();
  // Three in the cloud at once (its slots), and the device still runs its own one-at-a-time task beside them.
  assert.deepEqual(s.started.filter((n) => n.startsWith('c')), ['c1:boxes', 'c2:boxes', 'c3:boxes']);
  assert.deepEqual(s.started.filter((n) => n.startsWith('d')), ['d1:boxes'], 'one session per model on the device, cloud or not');
  assert.equal(q.usedMemoryMB(), 200 + 0, 'cloud tasks are not counted against this device\'s memory');
  await s.finish('c1:boxes');
  assert.ok(s.started.includes('c4:boxes'), 'a finished cloud task frees a cloud slot');
  assert.ok(!s.started.includes('d2:boxes'), 'but not a device one');
  await s.finish('d1:boxes');
  assert.ok(s.started.includes('d2:boxes'));
  // The service says it can take more: wider at once; never beyond MAX_CLOUD_SLOTS whatever it says.
  q.setCloudSlots(10);
  await tick();
  assert.ok(s.started.includes('c5:boxes'));
  q.setCloudSlots(10_000);
  assert.equal(q.cloudSlotCount, 32);
  q.setCloudSlots(0);
  assert.equal(q.cloudSlotCount, 1);
  q.cancelAll();
});

test('cloud lane: a full device (the photo on screen waiting for memory) never holds back the cloud', async () => {
  const s = stubs();
  const q = new PipelineScheduler(plan({ workers: 1, memoryBudgetMB: 300 }), s.run);
  void q.enqueue(light('busy', 'labels', 'siglip', 250)).catch(() => undefined);
  await tick();
  q.setUrgency('screen', 'screen');
  void q.enqueue(light('screen', 'boxes', 'rf', 250)).catch(() => undefined);
  void q.enqueue({ ...light('far', 'boxes', null, 64), lane: 'cloud' }).catch(() => undefined);
  await tick();
  assert.ok(s.started.includes('far:boxes'));
  assert.ok(!s.started.includes('screen:boxes'));
  q.cancelAll();
});
