import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  confirmCloudJob, consentCoversPlan, DEFAULT_PROCESSING_SETTINGS, normaliseOutput, parseProcessingEndpoint,
  parseProcessingSettings, parseServiceAbout, planProcessingJob, receiptText, type ProcessingFile, type ProcessingServiceAbout,
  breakEven, CLOUD_MARGIN, cloudConsentPoints, cloudConsentText, isLoopbackEndpoint, PROCESSING_PROTOCOL, serviceLanes,
} from './processingTarget';

const ON = { cloudEnabled: true, endpoint: 'https://process.example.test' };
const SERVICE: ProcessingServiceAbout = { service: 'inflight-processing', protocol: 2, kinds: ['develop', 'export'], maxInputBytes: 200_000_000, keepsCopies: false, concurrency: 1, directMaxBytes: 200_000_000, uploads: false, msPerMegapixel: null };
const raw = (id: string, size = 50_000_000, pixels: ProcessingFile['pixels'] = { width: 8256, height: 5504 }): ProcessingFile =>
  ({ id, name: `${id}.NEF`, size, isRaw: true, pixels });
const jpeg = (id: string): ProcessingFile => ({ id, name: `${id}.JPG`, size: 9_000_000, isRaw: false });

test('device is the default and cloud starts switched off with no service', () => {
  assert.deepEqual(DEFAULT_PROCESSING_SETTINGS, { cloudEnabled: false, endpoint: null });
  assert.deepEqual(parseProcessingSettings(undefined), DEFAULT_PROCESSING_SETTINGS);
  assert.deepEqual(parseProcessingSettings({ cloudEnabled: 'yes', endpoint: 'https://a.test' }), { cloudEnabled: false, endpoint: 'https://a.test' });
  // A damaged endpoint can never leave cloud switched on.
  assert.deepEqual(parseProcessingSettings({ cloudEnabled: true, endpoint: 'ftp://a.test' }), DEFAULT_PROCESSING_SETTINGS);
  assert.deepEqual(parseProcessingSettings({ cloudEnabled: true, endpoint: 'https://a.test/' }), { cloudEnabled: true, endpoint: 'https://a.test' });
});

test('an endpoint is https (or http on this computer) and never carries a credential', () => {
  assert.equal(parseProcessingEndpoint('https://process.example.test/v/'), 'https://process.example.test/v');
  assert.equal(parseProcessingEndpoint('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
  assert.equal(parseProcessingEndpoint('http://localhost:8787/'), 'http://localhost:8787');
  assert.equal(parseProcessingEndpoint('http://process.example.test'), null);
  assert.equal(parseProcessingEndpoint('https://user:secret@process.example.test'), null);
  assert.equal(parseProcessingEndpoint('https://process.example.test/?key=secret'), null);
  assert.equal(parseProcessingEndpoint('https://process.example.test/#t'), null);
  assert.equal(parseProcessingEndpoint('javascript:alert(1)'), null);
  assert.equal(parseProcessingEndpoint(42), null);
});

test('a device plan runs every chosen file and sends nothing', () => {
  const plan = planProcessingJob({ kind: 'export', files: [raw('a'), jpeg('b'), raw('a')], place: 'device', settings: DEFAULT_PROCESSING_SETTINGS });
  assert.equal(plan.blocked, null);
  assert.deepEqual(plan.run.map((f) => f.id), ['a', 'b']);
  assert.equal(plan.bytesToSend, 0);
  assert.equal(plan.consentText, null);
});

test('a cloud plan is blocked until Settings switch it on, a service is set and has answered', () => {
  const files = [raw('a')];
  assert.match(planProcessingJob({ kind: 'export', files, place: 'cloud', settings: DEFAULT_PROCESSING_SETTINGS, service: SERVICE }).blocked ?? '', /off.*Settings/);
  assert.match(planProcessingJob({ kind: 'export', files, place: 'cloud', settings: { cloudEnabled: true, endpoint: null }, service: SERVICE }).blocked ?? '', /No cloud processing service/);
  assert.match(planProcessingJob({ kind: 'export', files, place: 'cloud', settings: ON }).blocked ?? '', /not answered/);
  assert.match(planProcessingJob({ kind: 'develop', files, place: 'cloud', settings: ON, service: { ...SERVICE, kinds: ['export'] } }).blocked ?? '', /cannot do this kind/);
  assert.equal(planProcessingJob({ kind: 'export', files, place: 'cloud', settings: ON, service: SERVICE }).blocked, null);
});

test('a cloud plan sends only the chosen RAW files and says why the rest stay', () => {
  const plan = planProcessingJob({
    kind: 'export', files: [raw('a', 40_000_000), jpeg('b'), raw('c', 300_000_000), raw('d', 0)], place: 'cloud', settings: ON, service: SERVICE,
  });
  assert.deepEqual(plan.run.map((f) => f.id), ['a']);
  assert.deepEqual(plan.staysOnDevice.map((s) => [s.file.id, s.reason]), [
    ['b', 'The cloud service develops RAW files only for now.'],
    ['c', 'Larger than the service accepts (200 MB).'],
    ['d', 'This file could not be read.'],
  ]);
  assert.equal(plan.bytesToSend, 40_000_000);
  assert.match(plan.consentText ?? '', /^Send 1 original RAW file \(40 MB\) to the InFlight processing service to export them\?/);
  assert.match(plan.consentText ?? '', /Only the photos you chose are sent/);
  assert.match(plan.consentText ?? '', /originals are never changed/i);
  assert.match(plan.consentText ?? '', /InFlight cannot check it/);
  assert.match(plan.consentText ?? '', /3 chosen photos cannot go to the cloud/);
  const none = planProcessingJob({ kind: 'export', files: [jpeg('b')], place: 'cloud', settings: ON, service: SERVICE });
  assert.match(none.blocked ?? '', /None of the chosen photos/);
});

test('the estimate is in plain words, labelled as an estimate, and says nothing is charged', () => {
  const files = Array.from({ length: 24 }, (_, i) => raw(`p${i}`));
  const plan = planProcessingJob({ kind: 'develop', files, place: 'cloud', settings: ON, service: SERVICE });
  assert.equal(plan.estimate?.send, 'About 1.2 GB would be sent: 24 RAW files.');
  // 24 × 8256 × 5504 × 6 bytes of 16-bit TIFF.
  assert.equal(plan.estimate?.back, 'About 6.5 GB would come back as 24 new 16-bit TIFF files.');
  assert.equal(plan.estimate?.time, 'Sending takes about 16 minutes at 10 Mbit/s (an estimate; your connection decides).');
  assert.match(plan.estimate?.cost ?? '', /does not charge/);
  const small = planProcessingJob({ kind: 'export', files: [raw('a', 500_000, null)], output: { format: 'jpeg', longEdge: 2048 }, place: 'cloud', settings: ON, service: SERVICE, uplinkBytesPerSecond: 12_500_000 });
  assert.equal(small.estimate?.send, 'Under 1 MB would be sent: 1 RAW file.');
  assert.equal(small.estimate?.back, '1 new JPEG file would come back; their size is not known until they are made.');
  assert.equal(small.estimate?.time, 'Sending takes under a minute at 100 Mbit/s (an estimate; your connection decides).');
});

test('output choices are clamped; develop is always a full-size 16-bit TIFF', () => {
  assert.deepEqual(normaliseOutput('develop', { format: 'jpeg', longEdge: 100, quality: 0.6 }), { format: 'tiff16', longEdge: null, quality: 1 });
  assert.deepEqual(normaliseOutput('export', { format: 'tiff16', longEdge: 2048.4, quality: 3 }), { format: 'tiff16', longEdge: 2048, quality: 1 });
  assert.deepEqual(normaliseOutput('export', { longEdge: -5, quality: Number.NaN }), { format: 'jpeg', longEdge: null, quality: 0.92 });
});

test('a consent covers exactly the files and kind it was given for', () => {
  const plan = planProcessingJob({ kind: 'export', files: [raw('b'), raw('a')], place: 'cloud', settings: ON, service: SERVICE });
  const consent = confirmCloudJob(plan, 1_700_000_000_000);
  assert.deepEqual(consent.fileIds, ['a', 'b']);
  assert.equal(consentCoversPlan(consent, plan), true);
  const more = planProcessingJob({ kind: 'export', files: [raw('b'), raw('a'), raw('c')], place: 'cloud', settings: ON, service: SERVICE });
  assert.equal(consentCoversPlan(consent, more), false, 'a yes never covers an added file');
  const other = planProcessingJob({ kind: 'develop', files: [raw('b'), raw('a')], place: 'cloud', settings: ON, service: SERVICE });
  assert.equal(consentCoversPlan(consent, other), false, 'nor another kind of job');
  const bigger = planProcessingJob({ kind: 'export', files: [raw('b', 60_000_000), raw('a')], place: 'cloud', settings: ON, service: SERVICE });
  assert.equal(consentCoversPlan(consent, bigger), false, 'nor a changed file');
  assert.equal(consentCoversPlan(null, plan), false);
  assert.throws(() => confirmCloudJob(planProcessingJob({ kind: 'export', files: [raw('a')], place: 'cloud', settings: DEFAULT_PROCESSING_SETTINGS, service: SERVICE }), 1), /runnable cloud job/);
  assert.throws(() => confirmCloudJob(planProcessingJob({ kind: 'export', files: [raw('a')], place: 'device', settings: ON }), 1), /runnable cloud job/);
});

test('the service answer is checked before it is believed', () => {
  assert.deepEqual(parseServiceAbout({ ...SERVICE, kinds: ['export', 'mine-bitcoin'] }), { ...SERVICE, kinds: ['export'] });
  assert.equal(parseServiceAbout({ ...SERVICE, protocol: 1 }), null);
  assert.equal(parseServiceAbout({ ...SERVICE, maxInputBytes: -1 }), null);
  assert.equal(parseServiceAbout({ ...SERVICE, keepsCopies: 'no' }), null);
  assert.equal(parseServiceAbout(null), null);
});

test('a service on several instances: the app may send concurrency x instances photos at once, within sane bounds', () => {
  assert.equal(parseServiceAbout({ ...SERVICE, instances: 10 })?.instances, 10);
  assert.equal(serviceLanes(parseServiceAbout({ ...SERVICE, concurrency: 4, instances: 10 })!), 40);
  // Absent, one, nonsense or absurd: treated as one instance (unknown stays unknown, never more than it said).
  for (const instances of [undefined, 1, 0, -3, 2.5, '10', 101, Number.MAX_SAFE_INTEGER]) {
    const about = parseServiceAbout({ ...SERVICE, concurrency: 4, instances });
    assert.equal(about?.instances, undefined, String(instances));
    assert.equal(serviceLanes(about!), 4, String(instances));
  }
  assert.equal(serviceLanes({ concurrency: 64, instances: 100 }), 256, 'never more than 256 in flight');
  // The break-even counts every lane: 40 photos on 40 lanes take one photo's service time, not ten.
  const files: ProcessingFile[] = Array.from({ length: 40 }, (_, i) => ({ id: `f${i}`, name: '', size: 50_000_000, isRaw: true, pixels: { width: 6000, height: 4000 } }));
  const output = normaliseOutput('export', { format: 'jpeg', longEdge: null, quality: 0.92 });
  const one = breakEven({ files, output, service: { concurrency: 4, msPerMegapixel: 500 }, uplinkBytesPerSecond: 1e12, downlinkBytesPerSecond: 1e12 });
  const ten = breakEven({ files, output, service: { concurrency: 4, instances: 10, msPerMegapixel: 500 }, uplinkBytesPerSecond: 1e12, downlinkBytesPerSecond: 1e12 });
  assert.ok(ten.cloudMs < one.cloudMs / 5, `${ten.cloudMs} vs ${one.cloudMs}`);
});

test('the receipt says what happened and never more', () => {
  const base = { kind: 'export' as const, failed: [], notSent: 0, cancelled: false };
  assert.equal(receiptText({ ...base, place: 'cloud', sent: 24, returned: 24, copiesDeletedConfirmed: 24 }),
    'Ran in the cloud: 24 files sent, 24 returned, originals untouched, copies deleted from the service.');
  assert.equal(receiptText({ ...base, place: 'cloud', sent: 24, returned: 23, copiesDeletedConfirmed: 22, failed: [{ id: 'x', reason: 'r' }], notSent: 2 }),
    'Ran in the cloud: 24 files sent, 23 returned, 1 failed, originals untouched, the service did not confirm deleting 2 copies. 2 chosen photos stayed on this device.');
  assert.equal(receiptText({ ...base, place: 'cloud', sent: 0, returned: 0, copiesDeletedConfirmed: 0, cancelled: true }),
    'Ran in the cloud: 0 files sent, 0 returned, originals untouched, nothing was uploaded. Stopped before the end.');
  assert.equal(receiptText({ ...base, kind: 'develop', place: 'device', sent: 3, returned: 3, copiesDeletedConfirmed: 0 }),
    'Ran on this device: 3 files developed, nothing sent, originals untouched.');
});

test('break-even: the cloud is used only when it is estimated clearly faster, sending and receiving included', () => {
  const output = normaliseOutput('export', { format: 'jpeg', longEdge: null, quality: 0.9 });
  const files = Array.from({ length: 8 }, (_, i) => raw(`f${i}`, 50_000_000, { width: 6048, height: 4032 }));
  const service = { concurrency: 4, msPerMegapixel: 300 };
  // A home connection at the cautious 10 Mbit/s: sending 400 MB takes longer than doing them here.
  const slow = breakEven({ files, output, service });
  assert.equal(slow.cloudFaster, false);
  assert.match(slow.words, /^On this device about \d+ minutes?; in the cloud about \d+ minutes?, including sending and receiving \(estimates\)\.$/);
  // Fast fibre (1 Gbit/s) or this computer: four at once on the service wins.
  const fast = breakEven({ files, output, service, uplinkBytesPerSecond: 125_000_000 });
  assert.equal(fast.cloudFaster, true);
  assert.ok(fast.cloudMs <= fast.deviceMs * CLOUD_MARGIN);
  // A device measured as fast as the service, one file: not worth sending.
  assert.equal(breakEven({ files: files.slice(0, 1), output, service, uplinkBytesPerSecond: 125_000_000, deviceMsPerMegapixel: 300 }).cloudFaster, false);
  assert.equal(breakEven({ files: [], output, service }).cloudFaster, false);
  // A stage with no measured defaults is never sent on a guess; with measured rates it is routed like export.
  assert.equal(breakEven({ stage: 'models', files, output, service: { concurrency: 4, msPerMegapixel: null }, uplinkBytesPerSecond: 125_000_000 }).cloudFaster, false);
  assert.equal(breakEven({ stage: 'models', files, output, service, uplinkBytesPerSecond: 125_000_000, deviceMsPerMegapixel: 1300 }).cloudFaster, true);
});

test('the consent words say nothing is stored in the cloud: per job, deleted when it ends, never a library', () => {
  assert.match(cloudConsentText('export', 2, 96_000_000), /Nothing is stored in the cloud: each file is held only while its job runs and deleted when the job ends \(anything left over is removed within a day at the latest\), never listed, browsed or kept as a library\./);
});

test('the service answer carries its concurrency and limits, with safe defaults', () => {
  const plain = parseServiceAbout({ service: 'inflight-processing', protocol: PROCESSING_PROTOCOL, kinds: ['export'], maxInputBytes: 1000, keepsCopies: false });
  assert.deepEqual(plain, { service: 'inflight-processing', protocol: PROCESSING_PROTOCOL, kinds: ['export'], maxInputBytes: 1000, keepsCopies: false, concurrency: 1, directMaxBytes: 1000, uploads: false, msPerMegapixel: null });
  const full = parseServiceAbout({ ...plain, concurrency: 8, directMaxBytes: 5000, uploads: true, msPerMegapixel: 250 });
  assert.equal(full?.concurrency, 8);
  assert.equal(full?.directMaxBytes, 1000, 'never more than it accepts at all');
  assert.equal(full?.uploads, true);
  assert.equal(parseServiceAbout({ ...plain, concurrency: 0 })?.concurrency, 1);
  assert.equal(isLoopbackEndpoint('http://127.0.0.1:8787'), true);
  assert.equal(isLoopbackEndpoint('https://process.example.test'), false);
});

test('a receipt says how many were made on this device after the cloud could not', () => {
  assert.equal(receiptText({ place: 'cloud', kind: 'export', sent: 3, returned: 3, failed: [], copiesDeletedConfirmed: 3, notSent: 0, cancelled: false, fellBack: 1 }),
    'Ran in the cloud: 3 files sent, 2 returned, 1 made on this device instead, originals untouched, copies deleted from the service.');
});

test('the consent words come as short points, the question first, and join into the same text', () => {
  const points = cloudConsentPoints('export', 2, 96_000_000, 1);
  assert.match(points[0], /^Send 2 original RAW files \(96 MB\).*\?$/);
  assert.equal(points.at(-1), '1 chosen photo cannot go to the cloud and will not be sent.');
  assert.equal(cloudConsentText('export', 2, 96_000_000, 1), points.join(' '));
});

test('the 25% rule: the cloud must save at least a quarter of the device time, sending and receiving included', () => {
  assert.equal(CLOUD_MARGIN, 0.75);
  const output = normaliseOutput('export', { format: 'jpeg', longEdge: null, quality: 0.9 });
  const files = [raw('a', 35_000_000, { width: 8256, height: 5504 })];
  const service = { concurrency: 4, msPerMegapixel: 300 };
  const mp = (8256 * 5504) / 1e6;
  const link = { uplinkBytesPerSecond: 12_500_000, downlinkBytesPerSecond: 50_000_000 };
  // The cloud's time does not depend on this device's speed, so pick device speeds that put it at a given saving.
  const { cloudMs } = breakEven({ files, output, service, ...link });
  const saving = (share: number) => breakEven({ files, output, service, ...link, deviceMsPerMegapixel: cloudMs / (1 - share) / mp });
  assert.equal(saving(0.22).cloudFaster, false, 'a 22% saving is not enough');
  assert.equal(saving(0.2).cloudFaster, false, 'nor is the old 20%');
  assert.equal(saving(0.26).cloudFaster, true, 'a 26% saving is');
});
