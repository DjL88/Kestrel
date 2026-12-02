import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Engine, V3Job, V3Snapshot, V3TaskRequest } from '../contract';
import { endJob, newJob } from '../engine/jobs';
import { contractJobs, shareSaveProgressWords } from './jobs';
import { startCarouselSave } from './share/shareSave';
import { T, say } from './text';

const snap = (jobs: V3Job[]) => ({ jobs }) as unknown as V3Snapshot;
const shareJob = (extra: Partial<V3Job>) => endJob({ ...newJob('j1', 'export', 'Share · 1 photo', 1, 0), done: 1, ...extra }, 1, false);

test('a save that wrote nothing is never a tick: the desktop app once said "✓ Share · 1 photos" with no file', () => {
  const [receipt] = contractJobs(snap([shareJob({})])).receipts;
  assert.equal(receipt.summary, T.savedNothing);
  assert.equal(receipt.failed, true);
  assert.equal(receipt.reveal, undefined);
});

test('a desktop save says where it went and offers Show in folder for that place', () => {
  const [receipt] = contractJobs(snap([shareJob({ saved: { count: 1, where: '/Users/me/Pictures/InFlight Exports/run' } })])).receipts;
  assert.equal(receipt.failed, false);
  assert.ok(receipt.notes.includes(say('savedIn', { place: '/Users/me/Pictures/InFlight Exports/run' })));
  assert.equal(receipt.reveal, '/Users/me/Pictures/InFlight Exports/run');
});

test('a browser save says it was handed to the browser, and offers no folder', () => {
  const [receipt] = contractJobs(snap([shareJob({ saved: { count: 2, where: null } })])).receipts;
  assert.equal(receipt.failed, false);
  assert.ok(receipt.notes.includes(T.savedToDownloads));
  assert.equal(receipt.reveal, undefined);
});

test('a stopped save is not "nothing saved" and not a failure; a failed one names its reason', () => {
  const stopped = endJob(newJob('j2', 'export', null, 1, 0), 1, true);
  const [s] = contractJobs(snap([stopped])).receipts;
  assert.notEqual(s.summary, T.savedNothing);
  assert.equal(s.failed, false);
  const failed = shareJob({ failed: [{ id: 'a', name: 'A.jpg', message: 'msgExportFailed' }] });
  const [f] = contractJobs(snap([failed])).receipts;
  assert.equal(f.failed, true);
  assert.equal(f.summary, T.savedNothing);
  assert.equal(f.items[0].name, 'A.jpg');
});

test('a video saved says where; a video that reported no file does not say "Video saved."', () => {
  const saved = endJob({ ...newJob('v1', 'video', 'Video · a', 1, 0), done: 1, saved: { count: 1, where: '/Out/a.mp4' } }, 1, false);
  const [a] = contractJobs(snap([saved])).receipts;
  assert.equal(a.summary, T.videoSaved);
  assert.equal(a.reveal, '/Out/a.mp4');
  const none = endJob({ ...newJob('v2', 'video', 'Video · b', 1, 0), done: 1 }, 1, false);
  const [b] = contractJobs(snap([none])).receipts;
  assert.equal(b.summary, T.savedNothing);
  assert.equal(b.failed, true);
});

test('a Formats save (kind share) counts only the files really saved, says where, and lists each format', () => {
  const formats = (extra: Partial<V3Job>) => endJob({ ...newJob('s1', 'share', 'Share · 3 files from 1 photo', 3, 0), done: 3, ...extra }, 1, false);
  const [web] = contractJobs(snap([formats({ saved: { count: 3, where: null }, notes: ['Your frame: 1 file', 'Instagram 4:5: 1 file', 'Square 1:1: 1 file'] })])).receipts;
  assert.equal(web.title, 'Share · 3 files from 1 photo');
  assert.equal(web.summary, say('receiptShare', { saved: 3, total: 3 }));
  assert.ok(web.notes.includes(T.savedToDownloads));
  assert.ok(web.notes.includes('Instagram 4:5: 1 file'));
  assert.equal(web.failed, false);
  // One drawn file failed: two were saved, and the receipt says two, in the folder they were written to.
  const [desk] = contractJobs(snap([formats({ saved: { count: 2, where: '/Out/InFlight Exports/run' }, failed: [{ id: 'a', name: 'A.NEF', message: 'msgShareTooLarge' }] })])).receipts;
  assert.equal(desk.summary, say('receiptShare', { saved: 2, total: 3 }));
  assert.ok(desk.notes.includes(say('savedIn', { place: '/Out/InFlight Exports/run' })));
  assert.equal(desk.reveal, '/Out/InFlight Exports/run');
  // Done with nothing written is never "3 of 3 files saved".
  const [none] = contractJobs(snap([formats({ failed: [{ id: 'a', name: 'A.NEF', message: 'msgExportFailed' }] })])).receipts;
  assert.equal(none.summary, T.savedNothing);
  assert.equal(none.failed, true);
});

test('Carousel starts a file-count Share job rather than a photo-count export job', () => {
  const requests: V3TaskRequest[] = [];
  const engine = { startTask(request: V3TaskRequest) { requests.push(request); return 'carousel'; } } as V3Engine;
  assert.equal(startCarouselSave(engine, [], 92, true), 'carousel');
  assert.equal(requests[0]?.kind, 'share');
});

test('the Share progress line and Jobs receipt count only the written Carousel panels', () => {
  const base = newJob('c1', 'share', 'Carousel', 8, 0);
  const failed = [{ id: 'zip', name: 'Carousel part 1.zip', message: 'msgExportFailed' }];
  const partial = endJob({ ...base, done: 8, failed, saved: { count: 2, where: null } }, 1, false);
  assert.equal(shareSaveProgressWords(partial), say('saveDone', { count: 2 }));
  assert.equal(contractJobs(snap([partial])).receipts[0].summary, say('receiptShare', { saved: 2, total: 8 }));
  const stopped = endJob({ ...base, done: 7, saved: { count: 2, where: null } }, 1, true);
  assert.equal(shareSaveProgressWords(stopped), say('saveStopped', { count: 2 }));
  assert.equal(contractJobs(snap([stopped])).receipts[0].summary, say('receiptShare', { saved: 2, total: 8 }));
  const nothing = endJob({ ...base, done: 8, failed }, 1, false);
  assert.equal(shareSaveProgressWords(nothing), T.savedNothing);
  assert.equal(contractJobs(snap([nothing])).receipts[0].summary, T.savedNothing);
  assert.equal(shareSaveProgressWords({ ...base, done: 5 }), say('saveProgress', { done: 5, total: 8 }));
});
