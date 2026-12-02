import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COOL_DOWN_MS, CHUNK, QUIET_MS, createRunTickets, type RunTicketDeps } from './runTickets';
import { failureReason } from './connectivity';
import { developHalfOnService } from './hybridPipeline';
import { RUN_TICKET_HEADER } from '../core/runTicket';

function world(over: Partial<RunTicketDeps> = {}) {
  let now = 1_000_000;
  let n = 0;
  const reserved: { key: string; stage: string; count: number; megapixels?: number }[] = [];
  const settled: string[] = [];
  const timers: { fn: () => void; at: number }[] = [];
  const source = createRunTickets({
    reserve: async (body) => { reserved.push(body); return { header: `T-${body.key}`, expiresMs: now + 2 * 60 * 60 * 1000 }; },
    settle: async (key) => { settled.push(key); },
    now: () => now, newKey: () => `k${(n += 1)}`,
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; },
    clearTimeout: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
    ...over,
  });
  const advance = (ms: number) => { now += ms; for (const t of [...timers]) if (t.at <= now) { timers.splice(timers.indexOf(t), 1); t.fn(); } };
  return { source, reserved, settled, advance };
}

test('one reservation for a chunk of photos; one place per photo, however many calls; a new one when it is full, the old one settled', async () => {
  const w = world();
  const [a, b] = await Promise.all([w.source.ticketFor('analyse', 'p1', 3), w.source.ticketFor('analyse', 'p2', 3)]);
  assert.equal(w.reserved.length, 1, 'callers at the same moment share one reserve');
  assert.deepEqual(w.reserved[0], { key: 'k1', stage: 'analyse', count: 3 });
  assert.equal(a, 'T-k1');
  assert.equal(b, 'T-k1');
  assert.equal(await w.source.ticketFor('analyse', 'p1', 3), 'T-k1', 'the same photo again: no new place');
  assert.equal(await w.source.ticketFor('analyse', 'p3', 3), 'T-k1');
  assert.equal(await w.source.ticketFor('analyse', 'p4', 3), 'T-k2', 'full: a new reservation');
  await Promise.resolve();
  assert.deepEqual(w.settled, ['k1'], 'the full one is settled');
  assert.equal((await w.source.ticketFor('analyse', 'p5', 10_000)) !== null, true);
  assert.ok(w.reserved.every((r) => r.count <= CHUNK), 'never more than a chunk at once');
});

test('no runs: no ticket, and no asking again for a minute; then it asks again', async () => {
  let refuse = true;
  const w = world({ reserve: async (body) => { if (refuse) throw Object.assign(new Error('Not enough cloud runs'), { status: 402 }); return { header: `T-${body.key}`, expiresMs: Date.now() + 1e9 }; } });
  assert.equal(await w.source.ticketFor('preview', 'p1'), null);
  assert.equal(w.source.blocked('preview'), true);
  assert.equal(await w.source.ticketFor('preview', 'p2'), null, 'cooling down: nothing asked');
  assert.equal(w.source.blocked('analyse'), false, 'only that stage');
  refuse = false;
  w.advance(COOL_DOWN_MS + 1);
  assert.equal(w.source.blocked('preview'), false);
});

test('a ticket the service says is used up is let go; a bigger photo than reserved gets its own; quiet and hidden settle', async () => {
  const w = world();
  const t1 = await w.source.ticketFor('preview', 'a', 5, 24);
  w.source.spent('preview', t1!);
  await Promise.resolve();
  assert.deepEqual(w.settled, ['k1']);
  assert.equal(await w.source.ticketFor('preview', 'b', 5, 24), 'T-k2');
  assert.equal(await w.source.ticketFor('preview', 'c', 5, 46), 'T-k3', 'a 46 MP photo is not paid with a 24 MP reservation');
  assert.equal(w.reserved[2].megapixels, 46);
  w.advance(QUIET_MS + 1);
  await Promise.resolve();
  assert.ok(w.settled.includes('k3'), 'a quiet minute settles what is held');
  await w.source.ticketFor('analyse', 'x');
  await w.source.settleAll();
  assert.ok(w.settled.includes('k4'));
});

test('402 reads as "no cloud runs left", and a refusal never marks the service unreachable', () => {
  assert.equal(failureReason({ status: 402 }), 'no-runs');
  assert.equal(failureReason({ status: 403 }), 'refused');
});

test('an edit preview paid with a ticket sends the ticket, never the shared token', async () => {
  let headers: Record<string, string> = {};
  const fetcher = (async (_url: string, init: RequestInit) => {
    headers = init.headers as Record<string, string>;
    return new Response(new Uint8Array(16), { status: 200, headers: { 'x-inflight-stage': JSON.stringify({ stage: 'develop-half', width: 2, height: 2, fullSize: { width: 4, height: 4 } }) } });
  }) as unknown as typeof fetch;
  await developHalfOnService('http://127.0.0.1:8787', { directMaxBytes: 1_000_000, uploads: true, maxInputBytes: 2_000_000 }, new Blob([new Uint8Array(10)]),
    { ticket: 'T-abc', token: 'shared', fetch: fetcher }).catch(() => undefined);
  assert.equal(headers[RUN_TICKET_HEADER], 'T-abc');
  assert.equal(headers.authorization, undefined);
});
