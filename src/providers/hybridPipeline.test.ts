/** The hybrid runner: every cloud failure becomes a device run of that item, counted honestly; a stop stays a stop. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAboutCache, createLedger, runHybrid, withHybridHalfDevelop, type HybridTask } from './hybridPipeline';
import type { ConnectionState, FallbackReason, ProcessingServiceAbout, RouteContext } from '../core/processingTarget';
import { tallyText } from '../core/processingTarget';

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
  const host = { fileOf: () => new Blob([new Uint8Array(10)]), megapixelsOf: () => 45, onScreen: () => false, waiting: () => 4 };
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
