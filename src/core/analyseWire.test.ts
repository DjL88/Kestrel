import assert from 'node:assert/strict';
import test from 'node:test';
import { ANALYSE_CLOUD_MARGIN, analyseEstimate, decodeAnalyseRequest, encodeAnalyseRequest, livingSubjectFrom, speciesShortlistFrom } from './analyseWire';
import { routeStage, type ProcessingServiceAbout, type RouteContext } from './processingTarget';

test('a request round-trips; anything malformed or a full-size photo is refused in plain words', () => {
  const body = encodeAnalyseRequest({ tasks: ['outline'], image: { format: 'jpeg', width: 512, height: 341 }, box: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, score: 0.9 }, new Uint8Array([1, 2, 3]));
  const { header, image } = decodeAnalyseRequest(body);
  assert.deepEqual(header.tasks, ['outline']);
  assert.deepEqual([...image], [1, 2, 3]);
  assert.throws(() => decodeAnalyseRequest(new Uint8Array(10)), /Not an InFlight analysis request/);
  assert.throws(() => decodeAnalyseRequest(encodeAnalyseRequest({ tasks: ['labels'], image: { format: 'jpeg', width: 8256, height: 5504 } }, new Uint8Array(4))), /small preview/);
  assert.throws(() => decodeAnalyseRequest(encodeAnalyseRequest({ tasks: ['species'], image: { format: 'jpeg', width: 64, height: 64 } }, new Uint8Array(4))), /Say where the subject is/);
  assert.throws(() => decodeAnalyseRequest(encodeAnalyseRequest({ tasks: ['labels'], image: { format: 'rgba', width: 64, height: 64 } }, new Uint8Array(4))), /not readable/);
});

test('species only for a living subject: the labels decide, else the detector label; an aircraft or nothing known is not', () => {
  assert.equal(livingSubjectFrom([{ label: 'bird', score: 0.12 }], null), true);
  assert.equal(livingSubjectFrom([{ label: 'aircraft', score: 0.12 }], 'bird'), false);
  assert.equal(livingSubjectFrom([], 'dog'), true);
  assert.equal(livingSubjectFrom(null, null), false);
});

test('the species answer names a species only when it clearly stands out, and the shortlist keeps five relative shares', () => {
  const name = (n: string) => ({ common: n, scientific: `${n} sp.` }) as never;
  const clear = speciesShortlistFrom([{ label: name('Robin'), probability: 0.8 }, { label: name('Wren'), probability: 0.1 }]);
  assert.deepEqual(clear.answer, { common: 'Robin', scientific: 'Robin sp.', share: 0.8 });
  const close = speciesShortlistFrom([{ label: name('Robin'), probability: 0.5 }, { label: name('Wren'), probability: 0.4 }]);
  assert.equal(close.answer, 'unknown');
  assert.equal(speciesShortlistFrom(Array.from({ length: 9 }, (_, i) => ({ label: name(`S${i}`), probability: 0.1 }))).shortlist.length, 5);
});

test('the router times each analyse model by its own service figure, so a slow model gets a timeout it can meet', () => {
  const service: ProcessingServiceAbout = {
    service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 1e8, keepsCopies: false, concurrency: 2,
    directMaxBytes: 3e7, uploads: true, msPerMegapixel: 600, stages: ['analyse'], models: ['sam21-hiera-tiny'],
  };
  const context: RouteContext = {
    settings: { cloudEnabled: true, endpoint: 'http://127.0.0.1:8787' }, stages: { analyse: true }, consent: true,
    connection: { online: true, service: 'reachable' }, service, model: 'sam21-hiera-tiny', deviceMsPerMegapixel: 80_000,
  };
  const item = { id: 'a', bytes: 40_000, megapixels: 0.17, isRaw: false };
  const flat = routeStage('analyse', item, context);
  const outline = routeStage('analyse', item, { ...context, serviceMsPerMegapixel: 22_000 });
  assert.equal(outline.place, 'cloud');
  assert.ok(outline.cloudMs! > flat.cloudMs!);
  assert.ok(outline.timeoutMs! >= outline.cloudMs! * 3);
});

test('analysis follows the same 25% rule as cloud saves', () => {
  assert.equal(ANALYSE_CLOUD_MARGIN, 0.75);
  const base = { task: 'outline' as const, serviceMs: 1000, bytes: 0, uplinkBytesPerSecond: 1_000_000, roundTripMs: 0 };
  assert.equal(analyseEstimate({ ...base, deviceMs: 1250 }).place, 'device', 'a 20% saving is not enough');
  assert.equal(analyseEstimate({ ...base, deviceMs: 1334 }).place, 'cloud', 'a 25% saving is');
});
