import assert from 'node:assert/strict';
import test from 'node:test';
import type { V3StageState } from '../contract';
import { isHalfDeveloped, takeDevelopedAhead, type DevelopAheadSource } from './developAhead';

const half = () => ({ picture: new ArrayBuffer(64), fullSize: { width: 8256, height: 5504 } });

/** A pipeline stand-in: one photo, its develop state, and listeners woken by `move`. */
function fakePipeline(state: V3StageState, held: unknown = null, inPipeline = true) {
  let current = state;
  let developed = held;
  const listeners = new Set<() => void>();
  const source: DevelopAheadSource = {
    has: () => inPipeline,
    state: () => current,
    take: () => { const taken = developed; developed = null; return taken; },
    onChange: (_id, wake) => { listeners.add(wake); return () => listeners.delete(wake); },
  };
  const move = (next: V3StageState, result: unknown = null) => {
    current = next;
    if (result) developed = result;
    for (const wake of [...listeners]) wake();
  };
  return { source, move, listeners };
}

const limits = { startWaitMs: 200, maxWaitMs: 5_000 };

test('a develop the pipeline already made is handed over once, and only once', async () => {
  const made = half();
  const { source } = fakePipeline('done', made);
  assert.equal(await takeDevelopedAhead('p1', source, limits), made);
  assert.equal(await takeDevelopedAhead('p1', source, limits), null, 'the second edit develops again (the buffer went to the first)');
});

test('a develop still running is waited for, then taken (never a second develop queued behind it)', async () => {
  const pipe = fakePipeline('running');
  const made = half();
  const taken = takeDevelopedAhead('p1', pipe.source, limits);
  setTimeout(() => pipe.move('done', made), 30);
  assert.equal(await taken, made);
  assert.equal(pipe.listeners.size, 0, 'no listener is left behind');
});

test('a develop not started yet is waited for briefly; if it starts and ends, it is taken', async () => {
  const pipe = fakePipeline('waiting');
  const made = half();
  const taken = takeDevelopedAhead('p1', pipe.source, limits);
  setTimeout(() => pipe.move('running'), 20);
  setTimeout(() => pipe.move('done', made), 400); // longer than startWaitMs: once running, it is waited for
  assert.equal(await taken, made);
});

test('a develop that never starts is not waited for past startWaitMs: the edit develops itself', async () => {
  const pipe = fakePipeline('waiting');
  const started = Date.now();
  assert.equal(await takeDevelopedAhead('p1', pipe.source, limits), null);
  const waited = Date.now() - started;
  assert.ok(waited >= 180 && waited < 1_000, `waited ${waited} ms`);
});

test('nothing to wait for: not in the pipeline, skipped, failed', async () => {
  for (const [state, inPipeline] of [['waiting', false], ['skipped', true], ['failed', true]] as const) {
    const pipe = fakePipeline(state, null, inPipeline);
    const started = Date.now();
    assert.equal(await takeDevelopedAhead('p1', pipe.source, limits), null);
    assert.ok(Date.now() - started < 50, `${state} (in pipeline: ${inPipeline}) returned at once`);
  }
});

test('a running develop is waited for at most maxWaitMs', async () => {
  const pipe = fakePipeline('running');
  const started = Date.now();
  assert.equal(await takeDevelopedAhead('p1', pipe.source, { startWaitMs: 50, maxWaitMs: 150 }), null);
  assert.ok(Date.now() - started < 1_000);
});

test('only a held half develop is accepted (a transferred or foreign value is not)', () => {
  assert.equal(isHalfDeveloped(half()), true);
  assert.equal(isHalfDeveloped({ picture: new ArrayBuffer(0) }), false, 'a transferred buffer is empty');
  assert.equal(isHalfDeveloped(new ArrayBuffer(64)), false);
  assert.equal(isHalfDeveloped(null), false);
});
