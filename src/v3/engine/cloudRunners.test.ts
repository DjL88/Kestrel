/**
 * Opt-in cloud analysis behind the pipeline runners (pipelineRunners.ts `cloud`, src/providers/cloudAnalyse.ts), routed
 * by the one hybrid router (routeStage 'analyse' and runHybrid): the cloud is used only when the licence gate and the
 * person's Models switch allow it AND the router does (cloud on, Subject models switched on, connected, the service
 * lists the stage and the model, faster); any cloud failure runs that photo on this device; answers say and cache where
 * they ran. These drive the real analyser, router and runHybrid with a fake network.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhotoPipeline, memoryCache, RanInCloud, type PipelinePhoto } from './pipeline';
import { createPipelineRunners, PACK_PROVIDERS, type LabelsProvider } from './pipelineRunners';
import { foundFrom } from './found';
import { createCloudAnalyser } from '../../providers/cloudAnalyse';
import { createLedger } from '../../providers/hybridPipeline';
import { createStageConsents } from '../../providers/stageConsent';
import type { RunTicketSource } from '../../providers/runTickets';
import { RUN_TICKET_HEADER } from '../../core/runTicket';
import type { AnalyseAnswer, AnalyseTask } from '../../core/analyseWire';
import type { ProcessingServiceAbout, PipelineStage } from '../../core/processingTarget';
import type { PoolPlan } from './pipelineScheduler';

const plan: PoolPlan = { workers: 4, developSlots: 1, memoryBudgetMB: 6000 };
const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const picture = { width: 512, height: 341, source: {} as CanvasImageSource, photoId: 'p1' };
const signal = new AbortController().signal;
const allow = (id: string) => ({ ok: true as const, id, verdict: 'amber' as const });
const LABELS = 'siglip2-base-p16-224-int8';

let deviceCalls = 0;
const deviceLabels: LabelsProvider = {
  labelsUsable: async () => true,
  labelPicture: async () => { deviceCalls += 1; return [{ label: 'bird', score: 0.12 }]; },
};
PACK_PROVIDERS.labels = async () => deviceLabels;
PACK_PROVIDERS.mask = null;

const answer = (task: AnalyseTask, results: AnalyseAnswer['results'], state: 'ran' | 'failed' | 'skipped' = 'ran'): AnalyseAnswer => ({
  protocol: 1, keptCopy: false, results, timings: { decodeMs: 1, totalMs: 5, queuedMs: 0 },
  models: { [task]: { id: LABELS, sha256: { model: 'a'.repeat(64) }, version: 'pinned', state, runMs: 50 } },
});

const service: ProcessingServiceAbout = {
  service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 200_000_000, keepsCopies: false,
  concurrency: 2, directMaxBytes: 32_000_000, uploads: true, msPerMegapixel: 600, stages: ['analyse'], models: [LABELS],
};
const allStages = (analyse: boolean): Record<PipelineStage, boolean> => ({ measure: false, cull: false, 'develop-half': false, 'develop-full': true, export: true, analyse });

interface World { tickets?: RunTicketSource | null; lastHeaders?: Headers; onScreen?: string; waitMs?: number; consented: boolean; switch: boolean; online: boolean; service: ProcessingServiceAbout | null; reply: () => Promise<Response>; posts: number; failures: string[] }

function setup(world: Partial<World> = {}) {
  const w: World = { consented: true, switch: true, online: true, service, reply: async () => Response.json(answer('labels', { labels: [{ label: 'aircraft', score: 0.11 }] })), posts: 0, failures: [], ...world };
  const ledger = createLedger();
  const consents = createStageConsents();
  const endpoint = 'http://127.0.0.1:8787';
  if (w.consented) { consents.ask('analyse', endpoint, [{ id: 'p1', bytes: 1 }, { id: 'p2', bytes: 1 }]); consents.confirm('analyse', 1); }
  const cloud = createCloudAnalyser({
    consents, answerWaitMs: w.waitMs ?? 20, onScreen: (id) => id === w.onScreen, batch: () => [{ id: 'p9', bytes: 45_000 }],
    settings: () => ({ cloudEnabled: true, endpoint: 'http://127.0.0.1:8787' }),
    switches: () => allStages(w.switch),
    token: () => 'tok',
    connectivity: () => ({
      snapshot: () => ({ online: w.online, service: 'reachable', reason: null, retryAt: null }),
      reportFailure: (why) => { w.failures.push(why); }, reportSuccess: () => {},
    }),
    about: { get: () => w.service, refresh: () => {} },
    fetch: (async (_url: string, init?: RequestInit) => {
      w.posts += 1;
      w.lastHeaders = new Headers(init?.headers);
      if (!w.lastHeaders.get(RUN_TICKET_HEADER)) assert.equal(w.lastHeaders.get('authorization'), 'Bearer tok');
      return w.reply();
    }) as unknown as typeof fetch,
    encode: async () => new Uint8Array(20_000),
    tickets: () => w.tickets ?? null,
    ledger,
  });
  return { w, ledger, cloud, consents };
}

const runnersWith = (cloud: ReturnType<typeof setup>['cloud'], personOn = true) =>
  createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud, personOn: async () => personOn });

test('switched on but this photo not in a confirmed batch: nothing is sent, the person is asked, it runs here and counts as here', async () => {
  // This device has no labels model, so the only alternative to the cloud is no model at all: still nothing is sent.
  PACK_PROVIDERS.labels = async () => ({ labelsUsable: async () => false, labelPicture: async () => null });
  const { w, cloud, consents, ledger } = setup({ consented: false });
  const runners = runnersWith(cloud);
  assert.equal(await runners.usable!.labels!(), true, 'eligible, so the stage runs and asks');
  const out = await runners.labels!(picture, signal);
  assert.equal(out, null, 'no answer from here: the classical answer stands');
  assert.equal(w.posts, 0, 'no preview sent without a confirmed batch');
  assert.deepEqual(consents.pending().map((r) => [r.stage, r.ids]), [['analyse', ['p1', 'p9']]], 'one request names the whole batch');
  assert.match(consents.pending()[0].text, /never the RAW|preview/i);
  runners.modelsDone!(picture);
  assert.deepEqual([ledger.tally('analyse').cloud, ledger.tally('analyse').device], [0, 1]);
  // Confirmed: the next model of a photo in that batch is sent.
  consents.confirm('analyse', 2);
  const next = await runners.labels!({ ...picture, source: {} as CanvasImageSource }, signal);
  assert.ok(next instanceof RanInCloud);
  assert.equal(w.posts, 1);
  PACK_PROVIDERS.labels = async () => deviceLabels;
});

test('a confirmed batch covers only its own photos: another photo is asked about, not sent', async () => {
  const { w, cloud, consents } = setup();
  await runnersWith(cloud).labels!({ ...picture, source: {} as CanvasImageSource, photoId: 'p3' }, signal);
  assert.equal(w.posts, 0);
  assert.deepEqual(consents.pending()[0]?.ids, ['p3', 'p9']);
});

test('a photo waits for the answer: Send during the wait sends it; Keep on this device runs it here at once', async () => {
  deviceCalls = 0;
  const yes = setup({ consented: false, waitMs: 5_000 });
  const pending = runnersWith(yes.cloud).labels!(picture, signal);
  await settle();
  assert.equal(yes.w.posts, 0, 'nothing sent while the person has not answered');
  yes.consents.confirm('analyse', 3);
  assert.ok((await pending) instanceof RanInCloud);
  assert.equal(yes.w.posts, 1);
  assert.equal(deviceCalls, 0);

  const no = setup({ consented: false, waitMs: 5_000 });
  const started = Date.now();
  const here = runnersWith(no.cloud).labels!(picture, signal);
  await settle();
  no.consents.decline('analyse');
  assert.deepEqual(await here, [{ label: 'bird', score: 0.12 }]);
  assert.equal(no.w.posts, 0);
  assert.ok(Date.now() - started < 2_000, 'declining does not wait out the timer');
});

test('the photo on screen never waits for the card, and a Stop ends any wait at once', async () => {
  deviceCalls = 0;
  const screen = setup({ consented: false, waitMs: 5_000, onScreen: 'p1' });
  const t0 = Date.now();
  assert.deepEqual(await runnersWith(screen.cloud).labels!(picture, signal), [{ label: 'bird', score: 0.12 }]);
  assert.ok(Date.now() - t0 < 1_000, 'ran here at once');
  assert.equal(screen.w.posts, 0);
  assert.deepEqual(screen.consents.pending()[0]?.ids, ['p1', 'p9'], 'the rest of the batch is still asked about');

  const stop = new AbortController();
  const waiting = setup({ consented: false, waitMs: 5_000 });
  const t1 = Date.now();
  const run = runnersWith(waiting.cloud).labels!(picture, stop.signal);
  await settle();
  stop.abort();
  await assert.rejects(run);
  assert.ok(Date.now() - t1 < 1_000, 'Stop does not wait out the timer');
  assert.equal(waiting.w.posts, 0);
});

test('Subject models switched off in Settings: the device runs it, nothing is sent', async () => {
  deviceCalls = 0;
  const { w, cloud } = setup({ switch: false });
  const out = await runnersWith(cloud).labels!(picture, signal);
  assert.deepEqual(out, [{ label: 'bird', score: 0.12 }]);
  assert.equal(w.posts, 0);
  assert.equal(deviceCalls, 1);
});

test('switched on, connected, the service lists the model: the answer comes from the service, marked as made in the cloud, and counted', async () => {
  deviceCalls = 0;
  const { w, cloud, ledger } = setup();
  const runners = runnersWith(cloud);
  const out = await runners.labels!(picture, signal);
  assert.ok(out instanceof RanInCloud);
  assert.deepEqual(out.value, [{ label: 'aircraft', score: 0.11 }]);
  assert.equal(w.posts, 1);
  assert.equal(deviceCalls, 0, 'the device did not run it as well');
  assert.equal(ledger.tally('analyse').cloud, 0, 'counted once the photo is done, not per model');
  runners.modelsDone!(picture);
  assert.deepEqual([ledger.tally('analyse').cloud, ledger.tally('analyse').device], [1, 0]);
});

test('the service does not list this model, is not known yet, or there is no connection: the device runs it and nothing is sent', async () => {
  for (const world of [{ service: { ...service, models: [] } }, { online: false }, { service: null }]) {
    deviceCalls = 0;
    const { w, cloud } = setup(world);
    assert.deepEqual(await runnersWith(cloud).labels!(picture, signal), [{ label: 'bird', score: 0.12 }]);
    assert.equal(w.posts, 0);
    assert.equal(deviceCalls, 1);
  }
});

test('any cloud failure (network, 5xx, refusal, a model that failed there) runs that photo on this device and says why', async () => {
  const failures: Array<[() => Promise<Response>, string]> = [
    [async () => { throw new TypeError('fetch failed'); }, 'offline'],
    [async () => new Response('{}', { status: 503 }), 'error'],
    [async () => new Response('{}', { status: 401 }), 'refused'],
    [async () => Response.json(answer('labels', { labels: null }, 'failed')), 'error'],
  ];
  for (const [reply, why] of failures) {
    deviceCalls = 0;
    const { w, cloud, ledger } = setup({ reply });
    const runners = runnersWith(cloud);
    const out = await runners.labels!(picture, signal);
    assert.deepEqual(out, [{ label: 'bird', score: 0.12 }], why);
    assert.equal(deviceCalls, 1);
    assert.deepEqual(w.failures, [why]);
    runners.modelsDone!(picture);
    assert.equal(ledger.tally('analyse').fellBack, 1);
    assert.equal(ledger.tally('analyse').lastFallback, why);
  }
});

test('Jobs counts photos, not model calls: in the cloud only when every model of that photo ran there', async () => {
  let call = 0;
  const { cloud, ledger } = setup({ reply: async () => { call += 1; return call === 1 ? Response.json(answer('labels', { labels: [{ label: 'aircraft', score: 0.11 }] })) : new Response('{}', { status: 503 }); } });
  const runners = runnersWith(cloud);
  const one = { ...picture, source: {} as CanvasImageSource, photoId: 'p1' };
  await runners.labels!(one, signal); // cloud
  await runners.labels!(one, signal); // fell back: the same photo's second model
  runners.modelsDone!(one);
  const two = { ...picture, source: {} as CanvasImageSource, photoId: 'p2' };
  runners.modelsDone!(two); // nothing routed for this photo: not counted
  assert.deepEqual(ledger.tally('analyse'), { stage: 'analyse', cloud: 0, device: 1, fellBack: 1, lastFallback: 'error' });
});

test('a stop (abort) is not taken for a failure: nothing runs on the device', async () => {
  deviceCalls = 0;
  const stop = new AbortController();
  const { cloud } = setup({ reply: async () => { stop.abort(); throw Object.assign(new Error('stopped'), { name: 'AbortError' }); } });
  await assert.rejects(runnersWith(cloud).labels!(picture, stop.signal));
  assert.equal(deviceCalls, 0);
});

test('a model the person switched off in Models, or the gate refuses, never goes to the cloud', async () => {
  const off = setup();
  assert.ok(!((await runnersWith(off.cloud, false).labels!(picture, signal)) instanceof RanInCloud));
  assert.equal(off.w.posts, 0);
  const refused = setup();
  const none = createPipelineRunners({ fileOf: () => null, gate: (id) => ({ ok: false, id, why: 'switched-off' }), halfDevelop: null, cloud: refused.cloud, personOn: async () => true });
  assert.equal(none.labels, undefined);
  assert.equal(refused.w.posts, 0);
});

test('a stage with no model on this device is usable through the cloud only when the router would send it', async () => {
  PACK_PROVIDERS.labels = async () => ({ ...deviceLabels, labelsUsable: async () => false });
  assert.equal(await runnersWith(setup().cloud).usable!.labels!(), true);
  assert.equal(await runnersWith(setup({ switch: false }).cloud).usable!.labels!(), false);
  assert.equal(await runnersWith(setup({ online: false }).cloud).usable!.labels!(), false);
  PACK_PROVIDERS.labels = async () => deviceLabels;
});

test('the pipeline says where an answer was made, caches it with the answer, and says so again from the cache', async () => {
  const cache = memoryCache();
  const runners = {
    models: { labels: { id: LABELS, memoryMB: 450 }, boxes: { id: 'rfdetr-nano-fp16', memoryMB: 250 } },
    labels: async () => new RanInCloud([{ label: 'bird', score: 0.12 }]),
    boxes: async () => [{ label: 'bird', score: 0.9, box: { x: 0.3, y: 0.3, w: 0.3, h: 0.3 } }],
  };
  const photo: PipelinePhoto = { id: 'a', key: 'a.jpg:1:1', isRaw: false, focusBox: null, role: 'rest', picture: async () => picture };
  const p = createPhotoPipeline({ plan, runners, cache });
  p.add(photo);
  await settle();
  assert.deepEqual(p.results('a')!.ranIn, { labels: 'cloud', subject: 'device' });
  assert.equal(foundFrom(p.results('a'))!.analysedIn, 'both');
  // Reopened: both from the cache, still saying where each was made.
  const q = createPhotoPipeline({ plan, runners: { ...runners, labels: async () => { throw new Error('not asked again'); }, boxes: async () => { throw new Error('not asked again'); } }, cache });
  q.add(photo);
  await settle();
  assert.deepEqual(q.results('a')!.ranIn, { labels: 'cloud', subject: 'device' });
  assert.deepEqual(q.results('a')!.labels, [{ label: 'bird', score: 0.12 }]);
});

test('cloud lanes: the runners say how wide the cloud may go (the service across its instances), 0 when it is not routed', async () => {
  const on = setup({ service: { ...service, concurrency: 4, instances: 10 } });
  const runners = runnersWith(on.cloud);
  assert.equal(await runners.cloudLanes!.labels!(), 40);
  assert.equal(await runnersWith(setup({ switch: false }).cloud).cloudLanes!.labels!(), 0, 'Subject models off: no cloud lane');
  assert.equal(await runnersWith(setup({ online: false }).cloud).cloudLanes!.labels!(), 0, 'offline: no cloud lane');
  assert.equal(await runnersWith(on.cloud, false).cloudLanes!.labels!(), 0, 'the person\'s Models switch off: no cloud lane');
  assert.equal(createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null }).cloudLanes, undefined, 'no cloud at all: none');
});

test('cloud lanes: many photos falling back from the cloud at once still run this device\'s model one at a time', async () => {
  let inFlight = 0;
  let most = 0;
  PACK_PROVIDERS.labels = async () => ({
    labelsUsable: async () => true,
    labelPicture: async () => { inFlight += 1; most = Math.max(most, inFlight); await new Promise((r) => setTimeout(r, 10)); inFlight -= 1; return [{ label: 'bird', score: 0.2 }]; },
  });
  const { cloud, consents } = setup({ reply: async () => new Response('busy', { status: 503 }) });
  consents.ask('analyse', 'http://127.0.0.1:8787', Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, bytes: 1 })));
  consents.confirm('analyse', 2);
  const runners = runnersWith(cloud);
  const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => runners.labels!({ ...picture, source: {} as CanvasImageSource, photoId: `f${i}` }, signal)));
  assert.equal(answers.filter((a) => Array.isArray(a)).length, 6, 'every photo answered on this device');
  assert.equal(most, 1, 'never two at once on this device\'s one session');
  PACK_PROVIDERS.labels = async () => deviceLabels;
});

test('cloud runs: with a service that takes tickets, each photo goes with a ticket and never the shared token', async () => {
  const asked: string[] = [];
  const tickets: RunTicketSource = { ticketFor: async (stage, photo) => { asked.push(`${stage}:${photo}`); return 'T-1'; }, spent: () => {}, blocked: () => false, settleAll: async () => {} };
  const { w, cloud, ledger } = setup({ service: { ...service, tickets: true }, tickets });
  const out = await runnersWith(cloud).labels!(picture, signal);
  assert.ok(out instanceof RanInCloud);
  assert.equal(w.lastHeaders?.get(RUN_TICKET_HEADER), 'T-1');
  assert.equal(w.lastHeaders?.get('authorization'), null, 'the ticket pays: no shared token');
  assert.deepEqual(asked, ['analyse:p1']);
  runnersWith(cloud).modelsDone!(picture);
  assert.equal(ledger.tally('analyse').cloud, 1);
});

test('cloud runs: none left, the photo is done here and Jobs says "no cloud runs left"; the service is not marked down', async () => {
  const tickets: RunTicketSource = { ticketFor: async () => null, spent: () => {}, blocked: () => true, settleAll: async () => {} };
  const { w, cloud, ledger } = setup({ service: { ...service, tickets: true }, tickets });
  deviceCalls = 0;
  const runners = runnersWith(cloud);
  const out = await runners.labels!(picture, signal);
  assert.ok(Array.isArray(out), 'answered on this device');
  assert.equal(deviceCalls, 1);
  assert.equal(w.posts, 0, 'nothing sent');
  assert.equal(await cloud.lanes(), 0, 'no cloud lane while blocked');
  runners.modelsDone!(picture);
  assert.deepEqual([ledger.tally('analyse').device, ledger.tally('analyse').lastFallback], [1, 'no-runs']);
  assert.deepEqual(w.failures, ['no-runs'], 'reported as no runs, which never marks the service unreachable');
});

test('cloud runs: the service says the ticket is used up (402): it is let go and the photo is done here', async () => {
  let spent = '';
  const tickets: RunTicketSource = { ticketFor: async () => 'T-9', spent: (_s, t) => { spent = t; }, blocked: () => false, settleAll: async () => {} };
  const { cloud } = setup({ service: { ...service, tickets: true }, tickets, reply: async () => new Response('{}', { status: 402 }) });
  deviceCalls = 0;
  await runnersWith(cloud).labels!(picture, signal);
  assert.equal(spent, 'T-9');
  assert.equal(deviceCalls, 1);
});
