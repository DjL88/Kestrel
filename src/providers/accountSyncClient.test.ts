import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flushSync, pullSync, queueSync, readOutbox, setSyncOn, stopSyncAndDelete, syncOn, type SyncTransport } from './accountSyncClient.ts';

const memory = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); }, map }; };
function transport(answer: (method: string, path: string, body: unknown) => number, token: string | null = 'session') {
  const calls: string[] = [];
  const t: SyncTransport = {
    session: async () => token,
    request: async (method, path, _token, body) => { calls.push(`${method} ${path}`); const status = answer(method, path, body); return { status, body: status === 200 ? { setup: null, projects: [] } : null }; },
  };
  return { t, calls };
}
const build = {
  setup: () => ({ drives: [], copyTo: [] }),
  project: async (id: string) => (id === 'gone' ? null : { id, title: id, createdAt: 1, lastUpdatedAt: 2, photoCount: 0, picks: 0, edited: 0, locations: [], updatedAtMs: 3 }),
};

test('nothing is queued or sent while the switch is off', async () => {
  const store = memory();
  queueSync({ setup: true, projects: ['a'] }, store);
  assert.deepEqual(readOutbox(store), { setup: false, projects: [] });
  const { t, calls } = transport(() => 200);
  assert.equal(await flushSync(build, t, true, store), 'nothing');
  assert.deepEqual(calls, []);
});

test('on: drives then projects are sent; a project removed here is removed from the account; the outbox empties', async () => {
  const store = memory();
  setSyncOn(true, store);
  queueSync({ setup: true, projects: ['a', 'gone'] }, store);
  queueSync({ projects: ['a'] }, store);
  assert.deepEqual(readOutbox(store), { setup: true, projects: ['a', 'gone'] });
  const { t, calls } = transport(() => 200);
  assert.equal(await flushSync(build, t, true, store, 1_000), 'sent');
  assert.deepEqual(calls, ['POST /v1/sync/setup', 'POST /v1/sync/projects/a', 'POST /v1/sync/projects/gone/delete']);
  assert.deepEqual(readOutbox(store), { setup: false, projects: [] });
});

test('offline, signed out or not Pro: nothing is lost, it waits', async () => {
  const store = memory();
  setSyncOn(true, store);
  queueSync({ projects: ['a'] }, store);
  assert.equal(await flushSync(build, transport(() => 200).t, false, store), 'offline');
  assert.equal(await flushSync(build, transport(() => 200, null).t, true, store), 'signedOut');
  assert.equal(await flushSync(build, transport(() => 403).t, true, store), 'notPro');
  assert.deepEqual(readOutbox(store).projects, ['a']);
});

test('where the account stands: ready, Pro needed, or not offered by this server', async () => {
  assert.equal((await pullSync(transport(() => 200).t, true)).standing, 'ready');
  assert.equal((await pullSync(transport(() => 403).t, true)).standing, 'notPro');
  assert.equal((await pullSync(transport(() => 503).t, true)).standing, 'unavailable');
  assert.equal((await pullSync(transport(() => 200).t, false)).standing, 'offline');
});

test('"Stop syncing and delete" deletes the account copy, switches off and empties the outbox', async () => {
  const store = memory();
  setSyncOn(true, store);
  queueSync({ projects: ['a'] }, store);
  const { t, calls } = transport(() => 200);
  assert.equal(await stopSyncAndDelete(t, store), 'ok');
  assert.deepEqual(calls, ['POST /v1/sync/delete']);
  assert.equal(syncOn(store), false);
  assert.deepEqual(readOutbox(store), { setup: false, projects: [] });
});
