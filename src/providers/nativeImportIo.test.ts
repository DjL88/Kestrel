import assert from 'node:assert/strict';
import test from 'node:test';
import { createWholeFileReadQueue, fingerprintInTurn, nativeFingerprint, oneWholeFileReadAtATime, timedWholeFileRead, type WholeFileReadTiming } from './nativeImportIo';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('whole-file reads take turns (one reader on a spinning disk), in the order asked, and a failure does not stop the next', async () => {
  let reading = 0;
  let most = 0;
  const order: number[] = [];
  const read = (index: number, fail = false) => oneWholeFileReadAtATime(async () => {
    reading += 1; most = Math.max(most, reading);
    await wait(10);
    order.push(index);
    reading -= 1;
    if (fail) throw new Error('drive gone');
    return index;
  });
  const results = await Promise.allSettled([read(0), read(1, true), read(2), read(3)]);
  assert.equal(most, 1, 'never two whole-file reads at once');
  assert.deepEqual(order, [0, 1, 2, 3]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
});

test('a timed whole-file read keeps the wait for its turn apart from the read itself', async () => {
  let clock = 0;
  const now = () => clock;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  // Another photo's read is ahead in the queue and takes 50 ms of the clock.
  const ahead = oneWholeFileReadAtATime(async () => { await gate; clock += 50; });
  const timed = timedWholeFileRead(async () => { clock += 20; return 'read'; }, now);
  release();
  await ahead;
  const { value, timing } = await timed;
  assert.equal(value, 'read');
  assert.deepEqual(timing, { askedAt: 0, turnAt: 50, doneAt: 70 });
  assert.equal(timing.turnAt - timing.askedAt, 50, 'the queue wait');
  assert.equal(timing.doneAt - timing.turnAt, 20, 'the read alone, not the read ahead of it');
});

test("the app's fingerprint is timed only when it answered with a usable fingerprint", async () => {
  const heard: WholeFileReadTiming[] = [];
  const onTimed = (timing: WholeFileReadTiming) => { heard.push(timing); };
  const sha256 = 'ab'.repeat(32);
  let clock = 100;
  const now = () => clock;
  assert.equal(await fingerprintInTurn(async () => { clock += 30; return { sha256, size: 9 }; }, 9, onTimed, now), sha256);
  assert.deepEqual(heard, [{ askedAt: 100, turnAt: 100, doneAt: 130 }]);
  // No answer (a browser, an older build or an error), a wrong size or a malformed hash: the caller hashes the bytes
  // itself, and that is timed as the page's fingerprint, never as the app's read.
  assert.equal(await fingerprintInTurn(async () => null, 9, onTimed, now), null);
  assert.equal(await fingerprintInTurn(async () => ({ sha256, size: 8 }), 9, onTimed, now), null);
  assert.equal(await fingerprintInTurn(async () => ({ sha256: 'not hex', size: 9 }), 9, onTimed, now), null);
  assert.equal(await nativeFingerprint('/photos/one.nef', 9, onTimed), null, 'outside the desktop app');
  assert.equal(heard.length, 1);
  // A timing listener that throws never changes the answer.
  assert.equal(await fingerprintInTurn(async () => ({ sha256, size: 9 }), 9, () => { throw new Error('listener'); }, now), sha256);
});

test('an unanswered read fails its callers without starting concurrent native reads and the queue recovers', async () => {
  const inTurn = createWholeFileReadQueue(5);
  let release!: (value: string) => void;
  const native = new Promise<string>((resolve) => { release = resolve; });
  let started = 0;
  const first = inTurn(() => { started += 1; return native; });
  const second = inTurn(async () => { started += 1; return 'second'; });
  await Promise.all([assert.rejects(first, /timed out/), assert.rejects(second, /waiting for the drive/)]);
  assert.equal(started, 1, 'never overlap an unresolved native read');
  await assert.rejects(inTurn(async () => { started += 1; return 'third'; }), /waiting for the drive/);
  assert.equal(started, 1);
  release('late');
  await native;
  assert.equal(await inTurn(async () => { started += 1; return 'retry'; }), 'retry');
  assert.equal(started, 2);
});

test('a late native rejection also allows the next read', async () => {
  const inTurn = createWholeFileReadQueue(5);
  let fail!: (reason: Error) => void;
  const native = new Promise<string>((_, reject) => { fail = reject; });
  await assert.rejects(inTurn(() => native), /timed out/);
  fail(new Error('drive disconnected'));
  await native.catch(() => undefined);
  assert.equal(await inTurn(async () => 'retry'), 'retry');
});

test('an unavailable native fingerprint allows the caller to use its existing fallback', async () => {
  assert.equal(await fingerprintInTurn(async () => { throw new Error('drive unavailable'); }, 9), null);
});
