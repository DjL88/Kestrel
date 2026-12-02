import assert from 'node:assert/strict';
import test from 'node:test';
import { finish, isCurrentAttempt, isStuck, nextToStart, progress, setAside, skippedNow, start, stuckState, tryAgain, type StuckPolicy } from './stuckQueue';

const policy: StuckPolicy = { noProgressMs: 1000, maxTries: 3, retryAfterMs: 500 };

/** Run the queue: each photo answers by `answer` (done, or never). Returns the order photos finished in. */
function drive(ids: string[], answers: Record<string, 'done' | 'never'>, until = 20_000) {
  const state = stuckState(ids);
  const finished: string[] = [];
  const events: string[] = [];
  for (let now = 0; now <= until; now += 100) {
    if (state.current && isStuck(state, now, policy)) {
      const result = setAside(state, now, 'no-progress', policy)!;
      events.push(`${result.outcome}:${result.id}`);
    }
    if (!state.current) {
      const next = nextToStart(state, now, policy);
      if (next.id) {
        const attempt = start(state, next.id, now);
        if (answers[next.id] === 'done') { finish(state, next.id, attempt); finished.push(next.id); }
      }
    }
    if (!state.current && !state.queue.length) break;
  }
  return { state, finished, events };
}

test('a photo that never answers is set aside, the job carries on with the next one at once', () => {
  const { finished, events } = drive(['a', 'stuck', 'b', 'c'], { a: 'done', stuck: 'never', b: 'done', c: 'done' });
  assert.deepEqual(finished, ['a', 'b', 'c'], 'b and c are not held up behind the stuck one');
  assert.equal(events[0], 'later:stuck');
});

test('it is tried again only once the rest are done, then given up after its tries, with the reason kept', () => {
  const { state, events } = drive(['a', 'stuck', 'b'], { a: 'done', stuck: 'never', b: 'done' });
  assert.deepEqual(events, ['later:stuck', 'later:stuck', 'given-up:stuck'], 'three tries in all, then given up');
  assert.deepEqual(state.givenUp, [{ id: 'stuck', reason: 'no-progress' }]);
  assert.equal(state.queue.length, 0);
  assert.equal(state.current, null, 'never marked done');
});

test('slow is not stuck: a photo that keeps reporting progress is left alone', () => {
  const state = stuckState(['big']);
  const attempt = start(state, 'big', 0);
  for (let now = 500; now <= 5000; now += 500) {
    progress(state, 'big', attempt, now);
    assert.equal(isStuck(state, now + 900, policy), false, `still moving at ${now} ms`);
  }
  assert.equal(isStuck(state, 5000 + 1000, policy), true, 'only no progress for the whole limit counts');
});

test('a set-aside photo waits its retry time, and Jobs can list what is skipped for now', () => {
  const state = stuckState(['x']);
  start(state, 'x', 0);
  setAside(state, 1000, 'no-progress', policy);
  assert.deepEqual(skippedNow(state).map((e) => e.id), ['x']);
  assert.deepEqual(nextToStart(state, 1200, policy), { id: null, wakeAt: 1500 }, 'not before its wait');
  assert.equal(nextToStart(state, 1500, policy).id, 'x');
});

test('a late answer for an attempt already set aside does not count; Skip by hand works the same way', () => {
  const state = stuckState(['a', 'b']);
  const first = start(state, 'a', 0);
  assert.equal(setAside(state, 10, 'by-hand', policy)!.outcome, 'later');
  assert.equal(isCurrentAttempt(state, 'a', first), false);
  assert.equal(finish(state, 'a', first), false, 'the late answer is dropped');
  const b = start(state, 'b', 20);
  assert.equal(finish(state, 'b', b), true);
});

test('"Try again" from the receipt puts a given-up photo back with fresh tries', () => {
  const { state } = drive(['stuck'], { stuck: 'never' });
  assert.equal(state.givenUp.length, 1);
  assert.equal(tryAgain(state, 'stuck'), true);
  assert.deepEqual(state.queue, ['stuck']);
  assert.equal(state.entries.get('stuck')!.tries, 0);
  assert.equal(tryAgain(state, 'nope'), false);
});
