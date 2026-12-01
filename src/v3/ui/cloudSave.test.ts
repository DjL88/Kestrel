import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Job, V3Photo, V3Snapshot } from '../contract';
import { PROCESSING_PROTOCOL, type ProcessingServiceAbout } from '../../core/processingTarget';
import { confirmCloudJob, decideCloudSave, routeFor } from './cloudSave';
import { contractJobs } from './jobs';
import { T } from './text';

const photo = (id: string, kind: V3Photo['kind'] = 'raw', size = 48_000_000) =>
  ({ id, name: `${id}.NEF`, kind, size, edit: { pixels: { width: 6048, height: 4032 } } } as unknown as V3Photo);
const SERVICE: ProcessingServiceAbout = {
  service: 'inflight-processing', protocol: PROCESSING_PROTOCOL, kinds: ['develop', 'export'], maxInputBytes: 200_000_000, keepsCopies: false,
  concurrency: 4, directMaxBytes: 33_000_000, uploads: true, msPerMegapixel: 250,
};
const LOCAL = { cloudEnabled: true, endpoint: 'http://127.0.0.1:8787' };
const REMOTE = { cloudEnabled: true, endpoint: 'https://process.example.test' };
const photos = [photo('a'), photo('b'), photo('c', 'jpeg', 9_000_000)];

test('off by default: the save runs on this device and nothing is asked or sent', () => {
  const d = decideCloudSave({ photos, file: 'jpeg', quality: 92, settings: { cloudEnabled: false, endpoint: null }, service: SERVICE });
  assert.deepEqual(d, { use: 'device', why: 'off', plan: null, estimate: null });
});

test('switched on but the service has not answered: this device, with the reason', () => {
  const d = decideCloudSave({ photos, file: 'jpeg', quality: 92, settings: LOCAL, service: null });
  assert.equal(d.use, 'device');
  assert.equal(d.use === 'device' && d.why, 'blocked');
  assert.equal(d.plan?.blocked, 'The cloud processing service has not answered yet.');
});

test('a service on this computer, several RAWs: estimated faster, so the person is asked, for the RAWs only', () => {
  const d = decideCloudSave({ photos, file: 'tiff16', quality: 92, settings: LOCAL, service: SERVICE });
  assert.equal(d.use, 'ask');
  if (d.use !== 'ask') return;
  assert.deepEqual(d.plan.run.map((f) => f.id), ['a', 'b']);
  assert.deepEqual(d.plan.staysOnDevice.map((s) => s.reason), ['The cloud service develops RAW files only for now.']);
  assert.match(d.plan.consentText ?? '', /^Send 2 original RAW files \(96 MB\) to the InFlight processing service/);
  assert.ok(d.estimate.cloudMs < d.estimate.deviceMs);
  const route = routeFor(d.plan, confirmCloudJob(d.plan, 1), SERVICE, LOCAL.endpoint, { stillOn: () => true });
  assert.deepEqual(route.photoIds, ['a', 'b']);
  assert.equal(route.token, null);
});

test('a remote service over an unmeasured connection: not estimated faster, so the save stays here', () => {
  const d = decideCloudSave({ photos, file: 'jpeg', quality: 92, settings: REMOTE, service: SERVICE });
  assert.equal(d.use, 'device');
  assert.equal(d.use === 'device' && d.why, 'slower');
  // Measured fast upload (1 Gbit/s): now it is worth asking.
  assert.equal(decideCloudSave({ photos, file: 'jpeg', quality: 92, settings: REMOTE, service: SERVICE, uplinkBytesPerSecond: 125_000_000 }).use, 'ask');
});

test('the Jobs receipt says where photos ran and names each one made here after the cloud could not', () => {
  const job: V3Job = {
    id: 'j1', kind: 'export', name: null, status: 'done', done: 3, total: 3, currentId: null, currentName: null, startedAt: 1, endedAt: 2,
    failed: [], held: [], files: [], originalsUntouched: true, seen: false, saved: { count: 3, where: null },
    cloud: { sent: 2, returned: 1, fellBack: [{ id: 'b', name: 'b.NEF', reason: 'The service is busy. Try again later.' }], copiesDeletedConfirmed: 2, onDevice: 1 },
  };
  const { receipts } = contractJobs({ jobs: [job] } as unknown as V3Snapshot);
  assert.ok(receipts[0].notes.includes('1 in the cloud, 2 on this device'));
  assert.deepEqual(receipts[0].items, [{ photoId: 'b', name: 'b.NEF', reason: 'Made on this device instead. The cloud service said: The service is busy. Try again later.' }]);
  assert.equal(receipts[0].failed, false, 'made on this device is not a failure');
});
