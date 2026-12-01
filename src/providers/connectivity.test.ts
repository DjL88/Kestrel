/** The connectivity provider: platform state, the /healthz probe with timeout and backoff, and runner feedback. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKOFF_MS, createConnectivity, failureReason, REACHABLE_FOR_MS } from './connectivity';

function harness(answer: () => Promise<Response>) {
  let clock = 1_000_000;
  let online = true;
  const timers: { fn: () => void; at: number }[] = [];
  const handlers = new Map<string, () => void>();
  const asked: string[] = [];
  const connectivity = createConnectivity({
    endpoint: () => 'http://127.0.0.1:8787',
    fetch: (async (url: string) => { asked.push(url); return answer(); }) as unknown as typeof fetch,
    now: () => clock, online: () => online,
    events: { addEventListener: (type, fn) => handlers.set(type, fn), removeEventListener: (type) => handlers.delete(type) },
    setTimer: (fn, ms) => { const t = { fn, at: clock + ms }; timers.push(t); return t as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: (t) => { const i = timers.indexOf(t as unknown as { fn: () => void; at: number }); if (i >= 0) timers.splice(i, 1); },
  });
  return {
    connectivity, asked, timers, handlers,
    advance(ms: number) { clock += ms; },
    setOnline(value: boolean) { online = value; handlers.get(value ? 'online' : 'offline')?.(); },
  };
}

test('starts unknown; a good probe makes it reachable, and it goes stale again after a minute', async () => {
  const h = harness(async () => new Response('ok'));
  assert.equal(h.connectivity.snapshot().service, 'unknown');
  const state = await h.connectivity.probe();
  assert.equal(state.service, 'reachable');
  assert.equal(h.asked[0], 'http://127.0.0.1:8787/healthz');
  h.advance(REACHABLE_FOR_MS + 1);
  assert.equal(h.connectivity.snapshot().service, 'unknown');
});

test('a failed probe marks it unreachable and retries with backoff; a later success clears it', async () => {
  let up = false;
  const h = harness(async () => { if (!up) throw new TypeError('fetch failed'); return new Response('ok'); });
  const state = await h.connectivity.probe();
  assert.equal(state.service, 'unreachable');
  assert.equal(state.reason, 'offline');
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].at - 1_000_000, BACKOFF_MS[0]);
  h.connectivity.reportFailure('error');
  assert.equal(h.timers.length, 1, 'one retry pending, never a pile');
  assert.equal(h.timers[0].at - 1_000_000, BACKOFF_MS[1], 'backs off further');
  up = true;
  const retry = h.timers.shift()!;
  retry.fn();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.connectivity.snapshot().service, 'reachable');
});

test('a 5xx health answer is an error, a 401 a refusal; a timeout is a timeout', async () => {
  let status = 503;
  const h = harness(async () => new Response('no', { status }));
  assert.equal((await h.connectivity.probe()).reason, 'error');
  status = 401;
  assert.equal((await h.connectivity.probe()).reason, 'refused');
  const t = harness(async () => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); });
  assert.equal((await t.connectivity.probe()).reason, 'timeout');
});

test('the platform going offline wins at once; coming back online probes again', async () => {
  const h = harness(async () => new Response('ok'));
  await h.connectivity.probe();
  const seen: string[] = [];
  h.connectivity.subscribe((s) => seen.push(`${s.online}:${s.service}`));
  h.setOnline(false);
  assert.deepEqual([h.connectivity.snapshot().online, h.connectivity.snapshot().service], [false, 'unreachable']);
  h.setOnline(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.connectivity.snapshot().service, 'reachable');
  assert.ok(seen.includes('false:unreachable'));
});

test('runner feedback: a failed send marks it unreachable; a refusal about one photo does not', () => {
  const h = harness(async () => new Response('ok'));
  h.connectivity.reportSuccess();
  h.connectivity.reportFailure('refused');
  assert.equal(h.connectivity.snapshot().service, 'reachable');
  h.connectivity.reportFailure('timeout');
  assert.equal(h.connectivity.snapshot().service, 'unreachable');
  assert.equal(h.connectivity.snapshot().reason, 'timeout');
  h.connectivity.dispose();
  assert.equal(h.timers.length, 0);
  assert.equal(h.handlers.size, 0);
});

test('failure reasons', () => {
  assert.equal(failureReason(new TypeError('fetch failed')), 'offline');
  assert.equal(failureReason(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timeout');
  assert.equal(failureReason({ status: 413 }), 'refused');
  assert.equal(failureReason({ status: 500 }), 'error');
  assert.equal(failureReason(new Error('Could not reach the service.')), 'offline');
  assert.equal(failureReason(new Error('anything'), false), 'offline');
  assert.equal(failureReason(new Error('anything')), 'error');
});
