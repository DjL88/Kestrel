/**
 * Opt-in cloud analysis behind the pipeline runners (pipelineRunners.ts `cloud`, src/providers/cloudAnalyse.ts): the
 * cloud is used only when the gate, the person's switch and the cloud itself (on, confirmed, has the model, faster) all
 * say yes; any cloud failure runs that photo on this device; answers say and cache where they ran.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhotoPipeline, memoryCache, RanInCloud, type PipelinePhoto } from './pipeline';
import { createPipelineRunners, PACK_PROVIDERS, type LabelsProvider } from './pipelineRunners';
import { foundFrom } from './found';
import type { CloudAnalyser } from '../../providers/cloudAnalyse';
import { createCloudAnalyser, ANALYSE_CONSENT_KEY } from '../../providers/cloudAnalyse';
import type { AnalyseAnswer, AnalyseTask } from '../../core/analyseWire';
import type { PoolPlan } from './pipelineScheduler';

const plan: PoolPlan = { workers: 4, developSlots: 1, memoryBudgetMB: 6000 };
const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const picture = { width: 512, height: 341, source: {} as CanvasImageSource };
const signal = new AbortController().signal;
const allow = (id: string) => ({ ok: true as const, id, verdict: 'amber' as const });

let deviceCalls = 0;
const deviceLabels: LabelsProvider = {
  labelsUsable: async () => true,
  labelPicture: async () => { deviceCalls += 1; return [{ label: 'bird', score: 0.12 }]; },
};
PACK_PROVIDERS.labels = async () => deviceLabels;
PACK_PROVIDERS.mask = null;

const answer = (task: AnalyseTask, results: AnalyseAnswer['results'], state: 'ran' | 'failed' | 'skipped' = 'ran'): AnalyseAnswer => ({
  protocol: 1, keptCopy: false, results, timings: { decodeMs: 1, totalMs: 5 },
  models: { [task]: { id: 'x', sha256: { model: 'a'.repeat(64) }, version: 'pinned', state } },
});

function fakeCloud(opts: { worth?: boolean; answer?: AnalyseAnswer | undefined; throws?: Error } = {}) {
  const sent: AnalyseTask[] = [];
  const device: AnalyseTask[] = [];
  const cloud: CloudAnalyser = {
    worthSending: async () => opts.worth ?? true,
    run: async (task) => { sent.push(task); if (opts.throws) throw opts.throws; return opts.answer ? { answer: opts.answer } : undefined; },
    recordDevice: (task) => { device.push(task); },
  };
  return { cloud, sent, device };
}

test('cloud off (not worth it, or no route): the device runs it and the answer is a plain device answer', async () => {
  deviceCalls = 0;
  const { cloud, sent } = fakeCloud({ worth: false });
  const runners = createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud, personOn: async () => true });
  const out = await runners.labels!(picture, signal);
  assert.deepEqual(out, [{ label: 'bird', score: 0.12 }]);
  assert.equal(sent.length, 0);
  assert.equal(deviceCalls, 1);
});

test('cloud on, confirmed and faster: the answer comes from the service, wrapped as made in the cloud', async () => {
  deviceCalls = 0;
  const { cloud, sent } = fakeCloud({ answer: answer('labels', { labels: [{ label: 'aircraft', score: 0.11 }] }) });
  const runners = createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud, personOn: async () => true });
  const out = await runners.labels!(picture, signal);
  assert.ok(out instanceof RanInCloud);
  assert.deepEqual(out.value, [{ label: 'aircraft', score: 0.11 }]);
  assert.deepEqual(sent, ['labels']);
  assert.equal(deviceCalls, 0, 'the device did not run it as well');
});

test('any cloud failure (no answer, a network error) runs that photo on this device', async () => {
  for (const bad of [fakeCloud({ answer: undefined }), fakeCloud({ throws: new Error('network') })]) {
    deviceCalls = 0;
    const runners = createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud: bad.cloud, personOn: async () => true });
    const out = await runners.labels!(picture, signal);
    assert.deepEqual(bad.sent, ['labels']);
    assert.deepEqual(out, [{ label: 'bird', score: 0.12 }]);
    assert.equal(deviceCalls, 1);
    assert.deepEqual(bad.device, ['labels'], 'the device time is fed back to the estimate');
  }
});

test('a stop (abort) is not taken for a failure: nothing runs on the device', async () => {
  deviceCalls = 0;
  const abort = Object.assign(new Error('stopped'), { name: 'AbortError' });
  const { cloud } = fakeCloud({ throws: abort });
  const runners = createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud, personOn: async () => true });
  await assert.rejects(runners.labels!(picture, signal), /stopped/);
  assert.equal(deviceCalls, 0);
});

test('a model the person switched off, or the gate refuses, never goes to the cloud', async () => {
  const off = fakeCloud({ answer: answer('labels', { labels: [{ label: 'aircraft', score: 0.11 }] }) });
  const runners = createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud: off.cloud, personOn: async () => false });
  assert.ok(!((await runners.labels!(picture, signal)) instanceof RanInCloud));
  assert.equal(off.sent.length, 0);
  const refused = fakeCloud({ answer: answer('labels', { labels: [{ label: 'aircraft', score: 0.11 }] }) });
  const none = createPipelineRunners({ fileOf: () => null, gate: (id) => ({ ok: false, id, why: 'switched-off' }), halfDevelop: null, cloud: refused.cloud, personOn: async () => true });
  assert.equal(none.labels, undefined);
  assert.equal(refused.sent.length, 0);
});

test('a stage with no model on this device is usable through the cloud only when the cloud may take it', async () => {
  PACK_PROVIDERS.labels = async () => ({ ...deviceLabels, labelsUsable: async () => false });
  const on = createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud: fakeCloud().cloud, personOn: async () => true });
  assert.equal(await on.usable!.labels!(), true);
  const off = createPipelineRunners({ fileOf: () => null, gate: allow, halfDevelop: null, cloud: fakeCloud({ worth: false }).cloud, personOn: async () => true });
  assert.equal(await off.usable!.labels!(), false);
  PACK_PROVIDERS.labels = async () => deviceLabels;
});

test('cloudAnalyse: with no copy of the model on this device there is nothing to race, so the cloud takes it', async () => {
  const fetcher = (async () => Response.json(about)) as unknown as typeof fetch;
  const analyser = createCloudAnalyser({ route: () => route, fetch: fetcher, encode, uplink: () => 10_000_000 });
  analyser.recordDevice('labels', 10);
  assert.equal(await analyser.worthSending('labels', picture, true), false, 'this device runs it faster');
  assert.equal(await analyser.worthSending('labels', picture, false), true, 'this device cannot run it at all');
  assert.equal(await analyser.worthSending('outline', picture, false), false, 'still only a model the service has');
});

test('the pipeline says where an answer was made, caches it with the answer, and says so again from the cache', async () => {
  const cache = memoryCache();
  const runners = {
    models: { labels: { id: 'siglip2-base-p16-224-int8', memoryMB: 450 }, boxes: { id: 'rfdetr-nano-fp16', memoryMB: 250 } },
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

// ---- src/providers/cloudAnalyse.ts ----------------------------------------------------------------------------------

const route = { endpoint: 'http://127.0.0.1:8787', token: 'tok' };
const about = { protocol: 1, concurrency: 2, models: [{ task: 'labels', id: 'siglip2-base-p16-224-int8', available: true, version: 'v', msPerPhoto: 80 }, { task: 'outline', id: 'sam21-hiera-tiny', available: false, version: 'v', msPerPhoto: null }] };
const encode = async () => new Uint8Array(20_000);

test('cloudAnalyse: no route (off, or not confirmed for this window) asks nothing of the network', async () => {
  let calls = 0;
  const analyser = createCloudAnalyser({ route: () => null, fetch: (async () => { calls += 1; return new Response('{}'); }) as unknown as typeof fetch, encode });
  assert.equal(await analyser.worthSending('labels', picture), false);
  assert.equal(await analyser.run('labels', picture, {}), undefined);
  assert.equal(calls, 0);
});

test('cloudAnalyse: only a model the service has, only when faster; the token goes in the header; failed answers go back to the device', async () => {
  const seen: { url: string; auth: string | null }[] = [];
  let reply: AnalyseAnswer = answer('labels', { labels: [{ label: 'bird', score: 0.1 }] });
  const fetcher = (async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
    return init?.method === 'GET' ? Response.json(about) : Response.json(reply);
  }) as unknown as typeof fetch;
  const analyser = createCloudAnalyser({ route: () => route, fetch: fetcher, encode, uplink: () => 10_000_000 });
  assert.equal(await analyser.worthSending('labels', picture), true, 'native 80 ms vs ~1 s in the browser');
  assert.equal(await analyser.worthSending('outline', picture), false, 'the service does not have it');
  analyser.recordDevice('labels', 50);
  assert.equal(await analyser.worthSending('labels', picture), false, 'this device is faster than the round trip');
  assert.equal((await analyser.run('labels', picture, {}))?.answer.results.labels?.[0].label, 'bird');
  assert.ok(seen.every((s) => s.auth === 'Bearer tok'));
  assert.ok(seen.some((s) => s.url === 'http://127.0.0.1:8787/v1/analyse'));
  reply = answer('labels', { labels: null }, 'failed');
  assert.equal(await analyser.run('labels', picture, {}), undefined);
});

test('cloudAnalyse: a one-off model load or a wait behind other photos does not turn later photos away from the cloud', async () => {
  let clock = 0;
  const slow: AnalyseAnswer = { ...answer('labels', { labels: [{ label: 'bird', score: 0.1 }] }), timings: { decodeMs: 2, totalMs: 4060, queuedMs: 3000 } };
  slow.models.labels = { ...slow.models.labels!, runMs: 50, loadMs: 4000 };
  const fetcher = (async (_url: string, init?: RequestInit) => {
    if (init?.method === 'GET') return Response.json(about);
    clock += 7100; // 3 s queued + 4 s first load + 0.05 s run + the network
    return Response.json(slow);
  }) as unknown as typeof fetch;
  const analyser = createCloudAnalyser({ route: () => route, fetch: fetcher, encode, uplink: () => 10_000_000, now: () => clock });
  assert.ok(await analyser.run('labels', picture, {}));
  assert.equal(await analyser.worthSending('labels', picture), true, 'learned 50 ms per photo and a 40 ms round trip, not 7 s');
});

test('cloudAnalyse: the confirmation is for this window and this address only', async () => {
  const { confirmCloudAnalyse, cloudAnalyseConfirmedFor, stopCloudAnalyse } = await import('../../providers/cloudAnalyse');
  const map = new Map<string, string>();
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } };
  assert.equal(cloudAnalyseConfirmedFor(store), null);
  confirmCloudAnalyse('https://a.example', store);
  assert.equal(map.get(ANALYSE_CONSENT_KEY), 'https://a.example');
  assert.equal(cloudAnalyseConfirmedFor(store), 'https://a.example');
  stopCloudAnalyse(store);
  assert.equal(cloudAnalyseConfirmedFor(store), null);
});
