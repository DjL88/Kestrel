/** The hybrid pipeline's router (`routeStage`): every reason an item stays on this device, and when it goes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  routeStage, serviceOffers, tallyText, emptyTally, parseServiceAbout, PIPELINE_STAGES, CLOUD_CAPABLE_STAGES, DEVICE_ONLY_STAGES,
  type ProcessingServiceAbout, type RouteContext, type RouteItem, type PipelineStage,
} from './processingTarget';

const service: ProcessingServiceAbout = {
  service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 200_000_000, keepsCopies: false,
  concurrency: 8, directMaxBytes: 33_000_000, uploads: true, msPerMegapixel: 90, stages: ['develop-half'], models: ['siglip2'],
};
const raw: RouteItem = { id: 'a', bytes: 60_000_000, megapixels: 45, isRaw: true };
const ctx = (over: Partial<RouteContext> = {}): RouteContext => ({
  settings: { cloudEnabled: true, endpoint: 'http://127.0.0.1:8787' },
  stages: { 'develop-half': true, export: true, 'develop-full': true, analyse: true, measure: true, cull: true },
  consent: true, connection: { online: true, service: 'reachable' }, service, batch: 24, ...over,
});

test('a fast local service with everything on: the cloud, with a timeout', () => {
  const route = routeStage('develop-half', raw, ctx());
  assert.equal(route.place, 'cloud');
  assert.equal(route.reason, 'faster');
  assert.ok(route.timeoutMs! >= 5_000);
  assert.ok(route.cloudMs! < route.deviceMs!);
});

test('every reason to stay on this device, in order', () => {
  const cases: [string, PipelineStage, RouteItem, Partial<RouteContext>][] = [
    ['off', 'export', raw, { settings: { cloudEnabled: false, endpoint: 'http://127.0.0.1:8787' } }],
    ['off', 'export', raw, { settings: { cloudEnabled: true, endpoint: null } }],
    ['stage-off', 'develop-half', raw, { stages: { export: true } }],
    ['offline', 'develop-half', raw, { connection: { online: false, service: 'reachable' } }],
    ['offline', 'develop-half', raw, { consent: false, connection: { online: false, service: 'reachable' } }],
    ['unreachable', 'develop-half', raw, { connection: { online: true, service: 'unreachable' } }],
    ['no-consent', 'develop-half', raw, { consent: false }],
    ['no-service', 'develop-half', raw, { service: null }],
    ['stage-off', 'measure', raw, {}],
    ['stage-off', 'cull', raw, {}],
    ['not-offered', 'develop-half', raw, { service: { ...service, stages: undefined } }],
    ['model-not-offered', 'analyse', { ...raw, bytes: 300_000, megapixels: 0.7 }, { service: { ...service, stages: ['analyse'] }, model: 'bioclip2' }],
    ['not-raw', 'develop-half', { ...raw, isRaw: false }, {}],
    ['too-large', 'develop-half', { ...raw, bytes: 300_000_000 }, {}],
    ['too-large', 'develop-half', { ...raw, bytes: 0 }, {}],
  ];
  for (const [reason, stage, item, over] of cases) {
    const route = routeStage(stage, item, ctx(over));
    assert.equal(route.place, 'device', `${stage} ${reason}`);
    assert.equal(route.reason, reason, `${stage} ${reason}`);
    assert.equal(route.timeoutMs, null);
  }
});

test('break-even: a slow uplink to a distant service keeps RAW stages here; a quick one sends them', () => {
  const distant = { settings: { cloudEnabled: true, endpoint: 'https://processing.example' } };
  const slow = routeStage('develop-half', raw, ctx({ ...distant, uplinkBytesPerSecond: 1_250_000 }));
  assert.equal(slow.place, 'device');
  assert.equal(slow.reason, 'slower');
  const fast = routeStage('develop-full', raw, ctx({ ...distant, uplinkBytesPerSecond: 125_000_000, downlinkBytesPerSecond: 125_000_000 }));
  assert.equal(fast.place, 'cloud');
  // A device measured as quick as the service is never sent away.
  const quick = routeStage('export', raw, ctx({ deviceMsPerMegapixel: 5 }));
  assert.equal(quick.reason, 'slower');
});

test('the photo on screen: only a service that answered recently, timed as one photo, and never longer than here', () => {
  const unknown = routeStage('develop-half', { ...raw, onScreen: true }, ctx({ connection: { online: true, service: 'unknown' } }));
  assert.deepEqual([unknown.place, unknown.reason], ['device', 'on-screen']);
  const known = routeStage('develop-half', { ...raw, onScreen: true }, ctx());
  assert.equal(known.place, 'cloud');
  assert.ok(known.timeoutMs! <= known.deviceMs!, 'the screen never waits longer than this device would take');
  // Background items are amortised over the service's lanes; the screen is not, so it is never estimated quicker.
  const background = routeStage('develop-half', raw, ctx());
  assert.ok(known.cloudMs! >= background.cloudMs!);
});

test('measure and cull never leave this device, even switched on and offered by a fast local service with a big batch', () => {
  const offering = { ...service, stages: ['measure', 'cull'] as PipelineStage[] };
  for (const stage of ['measure', 'cull'] as const) {
    for (const endpoint of ['https://processing.example', 'http://127.0.0.1:8787']) {
      const route = routeStage(stage, { id: 'p', bytes: 150_000, megapixels: 0.17, isRaw: false },
        ctx({ service: offering, settings: { cloudEnabled: true, endpoint }, batch: 500, deviceMsPerMegapixel: 100_000 }));
      assert.equal(route.place, 'device', `${stage} ${endpoint}`);
      assert.equal(route.reason, 'stage-off', `${stage} ${endpoint}`);
    }
  }
  assert.deepEqual([...CLOUD_CAPABLE_STAGES], ['develop-half', 'develop-full', 'analyse', 'export']);
  assert.ok(PIPELINE_STAGES.every((stage) => DEVICE_ONLY_STAGES.has(stage) !== CLOUD_CAPABLE_STAGES.includes(stage)));
});

test('analyse needs the model on the service and goes when the device is slow at it', () => {
  const svc = { ...service, stages: ['analyse'] as PipelineStage[], models: ['siglip2', 'rfdetr'] };
  const route = routeStage('analyse', { id: 'p', bytes: 300_000, megapixels: 0.7, isRaw: false }, ctx({ service: svc, model: 'siglip2' }));
  assert.equal(route.place, 'cloud');
});

test('older services: Job kinds stand for develop-full and export; stages and models are parsed defensively', () => {
  const old = parseServiceAbout({ service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 10, keepsCopies: false })!;
  assert.equal(old.stages, undefined);
  assert.equal(serviceOffers(old, 'develop-full'), true);
  assert.equal(serviceOffers(old, 'develop-half'), false);
  const odd = parseServiceAbout({ service: 'inflight-processing', protocol: 2, kinds: [], maxInputBytes: 10, keepsCopies: false, stages: ['develop-half', 'mine-bitcoin'], models: ['siglip2', 4, '<script>'] })!;
  assert.deepEqual(odd.stages, ['develop-half']);
  assert.deepEqual(odd.models, ['siglip2']);
  assert.equal(PIPELINE_STAGES.length, 6);
});

test('the receipt line says how many ran where, and why some came back', () => {
  assert.equal(tallyText({ ...emptyTally('export'), cloud: 12, device: 4, fellBack: 4, lastFallback: 'offline' }), '12 in the cloud, 4 on this device — connection lost');
  assert.equal(tallyText({ ...emptyTally('develop-half'), cloud: 0, device: 3 }), '0 in the cloud, 3 on this device');
});

test('timeouts: one photo\'s whole time (not its share of a batch), queued, and generous until the service has measured the stage', () => {
  const unmeasured = routeStage('develop-half', raw, ctx({ batch: 8 }));
  assert.equal(unmeasured.place, 'cloud');
  // Not measured: never less than twice what this device would take.
  assert.ok(unmeasured.timeoutMs! >= unmeasured.deviceMs! * 2, `${unmeasured.timeoutMs} vs device ${unmeasured.deviceMs}`);
  const measured = routeStage('develop-half', raw, ctx({ batch: 8, service: { ...service, stageMsPerMegapixel: { 'develop-half': 200 } } }));
  assert.equal(measured.place, 'cloud');
  // One 45 MP photo at 200 ms/MP is 9 s on the service; with 8 photos over 8 lanes it is not queued: at least 27 s.
  assert.ok(measured.timeoutMs! >= 27_000, String(measured.timeoutMs));
  // The per-item estimate is still the batch share (for the break-even), far below the timeout.
  assert.ok(measured.cloudMs! < measured.timeoutMs! / 3);
});

test('the service\'s own stage speed is read and used', () => {
  const about = parseServiceAbout({ service: 'inflight-processing', protocol: 2, kinds: ['export'], maxInputBytes: 10, keepsCopies: false, stages: ['develop-half'], stageMsPerMegapixel: { 'develop-half': 180, measure: -1, bogus: 3 } })!;
  assert.deepEqual(about.stageMsPerMegapixel, { 'develop-half': 180 });
  const slow = routeStage('develop-half', raw, ctx({ service: { ...service, stageMsPerMegapixel: { 'develop-half': 5_000 } } }));
  assert.deepEqual([slow.place, slow.reason], ['device', 'slower']);
});
