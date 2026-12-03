/** The hybrid runner: every cloud failure becomes a device run of that item, counted honestly; a stop stays a stop. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAboutCache, createLedger, runHybrid, withHybridHalfDevelop, type HybridTask } from './hybridPipeline';
import type { ConnectionState, FallbackReason, ProcessingServiceAbout, RouteContext } from '../core/processingTarget';
import { tallyText } from '../core/processingTarget';
import type { RunTicketSource } from './runTickets';

const service: ProcessingServiceAbout = {
  service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 200_000_000, keepsCopies: false,
  concurrency: 4, directMaxBytes: 33_000_000, uploads: true, msPerMegapixel: 90, stages: ['develop-half'],
};

function link(initial: ConnectionState = { online: true, service: 'reachable' }) {
  let state = { ...initial, reason: null as FallbackReason | null, retryAt: null };
  const log: string[] = [];
  return {
    log,
    snapshot: () => state,
    reportFailure(why: FallbackReason) { log.push(`fail:${why}`); state = { ...state, service: 'unreachable', reason: why }; },
    reportSuccess() { log.push('ok'); state = { ...state, service: 'reachable', reason: null }; },
  };
}

const context = (connection: () => ConnectionState): (() => RouteContext) => () => ({
  settings: { cloudEnabled: true, endpoint: 'http://127.0.0.1:8787' }, stages: { 'develop-half': true }, consent: true,
  connection: connection(), service, batch: 8,
});

function task(over: Partial<HybridTask<string>> & { connectivity: ReturnType<typeof link> }): HybridTask<string> {
  return {
    stage: 'develop-half', item: { id: 'a', bytes: 60_000_000, megapixels: 45, isRaw: true },
    context: context(() => over.connectivity.snapshot()),
    cloud: async () => 'cloud', device: async () => 'device', ...over,
  };
}

test('kill the service mid-job: the item in flight and every item after it run here, the receipt says so', async () => {
  const ledger = createLedger();
  const connectivity = link();
  let serviceUp = true;
  const cloudCalls: string[] = [];
  const results: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    if (i === 12) serviceUp = false; // the service is killed after 12 photos
    const outcome = await runHybrid(task({
      connectivity, ledger, item: { id: `p${i}`, bytes: 60_000_000, megapixels: 45, isRaw: true },
      cloud: async () => { cloudCalls.push(`p${i}`); if (!serviceUp) throw new TypeError('fetch failed'); return `cloud ${i}`; },
      device: async () => `device ${i}`,
    }));
    results.push(outcome.value);
  }
  assert.equal(results.length, 16, 'every item completed');
  assert.equal(results.filter((r) => r.startsWith('cloud')).length, 12);
  assert.equal(cloudCalls.length, 13, 'only the one in flight tried the dead service; the rest went straight to the device');
  const tally = ledger.tally('develop-half');
  assert.deepEqual([tally.cloud, tally.device, tally.fellBack, tally.lastFallback], [12, 4, 4, 'offline']);
  assert.equal(tallyText(tally), '12 in the cloud, 4 on this device — connection lost');
});

test('a timeout, a refusal and a 5xx each run the item here, with their own reason', async () => {
  for (const [error, why] of [
    [Object.assign(new Error('slow'), { name: 'TimeoutError' }), 'timeout'],
    [Object.assign(new Error('too big'), { status: 413 }), 'refused'],
    [Object.assign(new Error('boom'), { status: 500 }), 'error'],
  ] as const) {
    const ledger = createLedger();
    const connectivity = link();
    const outcome = await runHybrid(task({ connectivity, ledger, cloud: async () => { throw error; } }));
    assert.equal(outcome.value, 'device');
    assert.equal(outcome.fellBack, why);
    assert.equal(ledger.tally('develop-half').lastFallback, why);
    assert.deepEqual(connectivity.log, [`fail:${why}`]);
  }
});

test('the cloud taking longer than its route allows is given up and done here', async () => {
  const connectivity = link();
  const outcome = await runHybrid(task({
    connectivity, ledger: createLedger(),
    // Never answers until aborted.
    cloud: (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    context: () => ({ ...context(() => connectivity.snapshot())(), batch: 1 }),
    item: { id: 'a', bytes: 1_000_000, megapixels: 0.5, isRaw: true, onScreen: true },
  }));
  assert.equal(outcome.value, 'device');
  assert.equal(outcome.fellBack, 'timeout');
});

test('the person stopping the job stops it: no device run behind their back', async () => {
  const stop = new AbortController();
  let deviceRan = false;
  await assert.rejects(runHybrid(task({
    connectivity: link(), ledger: createLedger(), signal: stop.signal,
    cloud: async () => { stop.abort(); throw Object.assign(new Error('stopped'), { name: 'AbortError' }); },
    device: async () => { deviceRan = true; return 'device'; },
  })));
  assert.equal(deviceRan, false);
});

test('an already stopped item never starts, whether routed to the cloud or this device', async () => {
  for (const online of [true, false]) {
    const signal = AbortSignal.abort();
    const ledger = createLedger();
    const connectivity = link({ online, service: 'reachable' });
    const calls: string[] = [];
    await assert.rejects(runHybrid(task({
      connectivity, ledger, signal,
      cloud: async () => { calls.push('cloud'); return 'cloud'; },
      device: async () => { calls.push('device'); return 'device'; },
    })), { name: 'AbortError' });
    assert.deepEqual(calls, []);
    assert.deepEqual(ledger.tallies(), []);
    assert.deepEqual(connectivity.log, []);
  }
});

test('Stop discards a late result from either route, including a local fallback already in flight', async () => {
  for (const route of ['cloud', 'device', 'fallback'] as const) {
    const stop = new AbortController();
    const ledger = createLedger();
    const connectivity = link({ online: route !== 'device', service: 'reachable' });
    const late = async () => { stop.abort(); return 'too late'; };
    await assert.rejects(runHybrid(task({
      connectivity, ledger, signal: stop.signal,
      cloud: route === 'fallback' ? async () => { throw new TypeError('fetch failed'); } : late,
      device: late,
    })), { name: 'AbortError' });
    assert.deepEqual(ledger.tallies(), []);
    assert.ok(!connectivity.log.includes('ok'), 'a cancelled cloud result is not a successful connection');
  }
});

test('offline from the start: nothing is tried, everything runs here and reads as connection lost', async () => {
  const ledger = createLedger();
  const connectivity = link({ online: false, service: 'unreachable' });
  let tried = 0;
  for (let i = 0; i < 3; i += 1) await runHybrid(task({ connectivity, ledger, cloud: async () => { tried += 1; return 'cloud'; } }));
  assert.equal(tried, 0);
  assert.equal(tallyText(ledger.tally('develop-half')), '0 in the cloud, 3 on this device — connection lost');
});

test('back online: new items go to the cloud again', async () => {
  const ledger = createLedger();
  const connectivity = link({ online: true, service: 'unreachable' });
  await runHybrid(task({ connectivity, ledger }));
  connectivity.reportSuccess();
  const outcome = await runHybrid(task({ connectivity, ledger }));
  assert.equal(outcome.place, 'cloud');
  assert.deepEqual([ledger.tally('develop-half').cloud, ledger.tally('develop-half').device], [1, 1]);
});

test('the engine wrapper: off by default never touches the network; on, it asks about once and routes', async () => {
  const deviceCalls: string[] = [];
  const device = async (id: string) => { deviceCalls.push(id); return { picture: new ArrayBuffer(8), fullSize: null }; };
  const host = { fileOf: () => new Blob([new Uint8Array(10)]), megapixelsOf: () => 45, onScreen: () => false, batch: () => [{ id: 'a', bytes: 10 }] };
  let asked = 0;
  const about = createAboutCache(() => 'http://127.0.0.1:8787', async () => { asked += 1; return service; });
  const off = withHybridHalfDevelop(device, host, about, { settings: () => ({ cloudEnabled: false, endpoint: null }) })!;
  await off('a', new AbortController().signal);
  assert.deepEqual(deviceCalls, ['a']);
  assert.equal(asked, 0, 'cloud off: not even /v1/about is asked');
  assert.equal(withHybridHalfDevelop(undefined, host, about), undefined, 'no device develop, nothing to wrap');
});

test('the about cache asks at most once a minute per address', async () => {
  let clock = 0;
  let asked = 0;
  const cache = createAboutCache(() => 'http://127.0.0.1:8787', async () => { asked += 1; return service; }, () => clock);
  cache.refresh(); cache.refresh();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cache.get(), service);
  clock += 30_000; cache.refresh();
  clock += 31_000; cache.refresh();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked, 2);
});

// ---------------------------------------------------------------- per-batch consent (the Settings switch only makes it eligible)

import { createStageConsents } from './stageConsent';
import type { Connectivity } from './connectivity';

function halfPicture(): ArrayBuffer {
  const buffer = new ArrayBuffer(8 + 2 * 2 * 6);
  const view = new DataView(buffer);
  view.setUint32(0, 2, true); view.setUint32(4, 2, true);
  return buffer;
}

async function wrapperHarness(options: { fileOf?: () => Blob | Promise<Blob>; tickets?: RunTicketSource } = {}) {
  let endpoint = 'http://127.0.0.1:8787';
  const consents = createStageConsents();
  const sent: string[] = [];
  const deviceRuns: string[] = [];
  const fetcher = (async (url: string) => {
    sent.push(url);
    return new Response(halfPicture(), { headers: { 'x-inflight-stage': JSON.stringify({ stage: 'develop-half', width: 2, height: 2, fullSize: { width: 4, height: 4 } }) } });
  }) as unknown as typeof fetch;
  const about = createAboutCache(() => endpoint, async () => ({ ...service, tickets: !!options.tickets }));
  about.refresh();
  await new Promise((r) => setTimeout(r, 0));
  const connectivity = link() as unknown as Connectivity;
  const ledger = createLedger();
  // The stage switched on in Settings (eligible) — but nothing confirmed.
  const switches = { version: 1, on: { 'develop-half': 1 } };
  const store = new Map<string, string>([['inflight.processing.stages.v1', JSON.stringify(switches)]]);
  (globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  const batch = ['a', 'b', 'c'].map((id) => ({ id, bytes: 60_000_000 }));
  const run = withHybridHalfDevelop(async (id) => { deviceRuns.push(id); return { picture: halfPicture(), fullSize: null }; }, {
    fileOf: options.fileOf ?? (() => new Blob([new Uint8Array(1000)])), megapixelsOf: () => 45, onScreen: () => false, batch: () => batch,
  }, about, { settings: () => ({ cloudEnabled: true, endpoint }), connectivity: () => connectivity, ledger, consents, fetch: fetcher, token: () => null, tickets: () => options.tickets ?? null })!;
  return { run, consents, sent, deviceRuns, ledger, about, setEndpoint: (next: string) => { endpoint = next; } };
}

test('switched on in Settings but not confirmed: nothing is sent, the photo runs here, and the batch is asked for', async () => {
  const h = await wrapperHarness();
  await h.run('a', new AbortController().signal);
  assert.deepEqual(h.sent, [], 'no request carries a photo before the person confirms');
  assert.deepEqual(h.deviceRuns, ['a']);
  const [request] = h.consents.pending();
  assert.equal(request.stage, 'develop-half');
  assert.deepEqual(request.ids, ['a', 'b', 'c']);
  assert.match(request.text, /^Send 3 original RAW files \(180 MB\) to the InFlight processing service at 127\.0\.0\.1:8787/);
  assert.match(request.text, /built to delete each file when the job ends; it keeps no copies\. InFlight cannot check that/);
  // Asked once for the batch, not once per photo.
  await h.run('b', new AbortController().signal);
  assert.equal(h.consents.pending().length, 1);
  assert.deepEqual(h.sent, []);
});

test('confirmed: exactly the confirmed photos go, at exactly the confirmed address; a changed address asks again', async () => {
  const h = await wrapperHarness();
  await h.run('a', new AbortController().signal);
  const record = h.consents.confirm('develop-half', 1234)!;
  assert.deepEqual([...record.ids], ['a', 'b', 'c']);
  assert.equal(record.atMs, 1234);
  await h.run('b', new AbortController().signal);
  assert.deepEqual(h.sent, ['http://127.0.0.1:8787/v1/stages/develop-half']);
  assert.equal(h.ledger.tally('develop-half').cloud, 1);
  // The address changes: the earlier "yes" does not cover it. Nothing is sent there, and the batch is asked again.
  h.setEndpoint('http://127.0.0.1:9999');
  h.about.refresh();
  await new Promise((r) => setTimeout(r, 0));
  await h.run('c', new AbortController().signal);
  assert.equal(h.sent.length, 1, 'nothing sent to the new address');
  assert.equal(h.consents.pending()[0]?.endpoint, 'http://127.0.0.1:9999');
});

test('"Keep on this device": those photos are never asked about again and never sent', async () => {
  const h = await wrapperHarness();
  await h.run('a', new AbortController().signal);
  h.consents.decline('develop-half');
  for (const id of ['a', 'b', 'c']) await h.run(id, new AbortController().signal);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.consents.pending(), []);
});

test('the about cache: ready() waits for the first answer, but never past its limit', async () => {
  let answer: (v: ProcessingServiceAbout) => void = () => undefined;
  const slow = createAboutCache(() => 'http://127.0.0.1:8787', () => new Promise((resolve) => { answer = resolve; }));
  const waiting = slow.ready(1_000);
  setTimeout(() => answer(service), 10);
  assert.equal(await waiting, service);
  const never = createAboutCache(() => 'http://127.0.0.1:8787', () => new Promise(() => undefined));
  const started = Date.now();
  assert.equal(await never.ready(50), null);
  assert.ok(Date.now() - started < 1_000);
});

test('standing "always": sends without asking; after Revoke the very next photo is not sent', async () => {
  const h = await wrapperHarness();
  h.consents.confirmAlways('develop-half', 'http://127.0.0.1:8787', 1);
  await h.run('a', new AbortController().signal);
  assert.deepEqual(h.sent, ['http://127.0.0.1:8787/v1/stages/develop-half']);
  assert.deepEqual(h.consents.pending(), [], 'nothing asked');
  h.consents.revoke('develop-half');
  await h.run('b', new AbortController().signal);
  assert.equal(h.sent.length, 1, 'nothing more sent once revoked');
  assert.equal(h.consents.pending().length, 1, 'asks again');
});

test('Stop during the original read does not ask for consent or start a local develop', async () => {
  const stop = new AbortController();
  const h = await wrapperHarness({ fileOf: async () => { stop.abort(); return new Blob(['original']); } });
  await assert.rejects(h.run('a', stop.signal), { name: 'AbortError' });
  assert.deepEqual(h.consents.pending(), []);
  assert.deepEqual(h.deviceRuns, []);
  assert.deepEqual(h.sent, []);
});

test('Stop while waiting for a cloud ticket keeps the RAW on this device', async () => {
  const stop = new AbortController();
  const h = await wrapperHarness({
    tickets: {
      ticketFor: async () => { stop.abort(); return 'test-ticket'; },
      spent() {}, blocked: () => false, settleAll: async () => {},
    },
  });
  h.consents.confirmAlways('develop-half', 'http://127.0.0.1:8787', 1);
  const result = await h.run('a', stop.signal).then(() => null, (error: unknown) => error);
  assert.deepEqual(h.sent, [], 'no request carried the original after cancellation');
  assert.ok(result instanceof Error && result.name === 'AbortError');
  assert.deepEqual(h.deviceRuns, []);
  assert.deepEqual(h.ledger.tallies(), []);
});
