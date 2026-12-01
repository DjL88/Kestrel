/** Per-batch and standing ("always") cloud consent for the hybrid pipeline's background stages and saves. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStageConsents, STANDING_KEY } from './stageConsent';

const A = 'https://processing.example';
const B = 'https://other.example';
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };
const batch = (...ids: string[]) => ids.map((id) => ({ id, bytes: 60_000_000 }));

test('nothing is covered without a consent; a batch covers exactly its photos', () => {
  const c = createStageConsents(memory());
  assert.equal(c.covers('develop-half', 'a', A), false);
  c.ask('develop-half', A, batch('a', 'b'));
  assert.equal(c.pending().length, 1);
  c.confirm('develop-half', 1);
  assert.equal(c.covers('develop-half', 'a', A), true);
  assert.equal(c.covers('develop-half', 'z', A), false, 'a new photo is not covered by an earlier batch');
});

test('"Always" covers every later batch of that stage at that address, and asks nothing more', () => {
  const c = createStageConsents(memory());
  c.ask('develop-half', A, batch('a'));
  const record = c.confirmAlways('develop-half', A, 1234);
  assert.equal(record.atMs, 1234);
  assert.equal(record.sends, 'originals');
  assert.match(record.text, /^Always send the original RAW files of your picks.*at processing\.example.*revoke it in Settings › Cloud processing/);
  assert.deepEqual(c.pending(), [], 'the waiting batch is covered');
  assert.equal(c.covers('develop-half', 'later-photo', A), true);
  c.ask('develop-half', A, batch('x', 'y'));
  assert.deepEqual(c.pending(), [], 'a new batch is not asked again');
  assert.equal(c.covers('analyse', 'x', A), false, 'only for that stage');
});

test('a changed address is not covered and asks again', () => {
  const c = createStageConsents(memory());
  c.confirmAlways('develop-half', A, 1);
  assert.equal(c.covers('develop-half', 'a', B), false);
  c.ask('develop-half', B, batch('a'));
  assert.equal(c.pending()[0]?.endpoint, B);
});

test('revoke takes effect for the very next photo', () => {
  const c = createStageConsents(memory());
  c.confirmAlways('analyse', A, 1);
  assert.equal(c.covers('analyse', 'a', A), true);
  c.revoke('analyse');
  assert.equal(c.covers('analyse', 'a', A), false);
  assert.equal(c.standing('analyse', A), null);
  c.ask('analyse', A, batch('a'));
  assert.equal(c.pending().length, 1, 'asks again');
});

test('kept on this device with its time and words; a record claiming more than the stage sends is not believed', () => {
  const store = memory();
  createStageConsents(store).confirmAlways('export', A, 42);
  const again = createStageConsents(store);
  assert.equal(again.standing('export', A)?.atMs, 42);
  assert.match(again.standing('export', A)!.text, /original RAW files of your saves/);
  // Someone edits the stored record so subject models may send originals: it is dropped, nothing is covered.
  store.setItem(STANDING_KEY, JSON.stringify([{ stage: 'analyse', endpoint: A, atMs: 1, text: 'x', sends: 'originals', version: 1 }]));
  assert.equal(createStageConsents(store).covers('analyse', 'a', A), false);
});

test('"Keep on this device" is remembered for those photos and never asked again', () => {
  const c = createStageConsents(memory());
  c.ask('develop-half', A, batch('a', 'b'));
  c.decline('develop-half');
  c.ask('develop-half', A, batch('a', 'b'));
  assert.deepEqual(c.pending(), []);
  assert.equal(c.declined('develop-half', 'a', A), true);
});
