/**
 * Owner's report, 30 Nov: zoomed in, the dippers looked like the camera's embedded JPEG while the line under the photo
 * said "From the sensor · Refining detail · 0%" for minutes; and "I tried to export … I have no idea where it saved to".
 * These are the words that now say what is on screen, what full detail is doing, and where a file went.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { V3Job, V3Snapshot } from '../contract';
import { numberedName, runFolderName } from '../engine/saveFile';
import { needsDetail } from './canvasView';
import { detailWords, screenWords } from './editStatus';
import { contractJobs, runningStatus, savedWhereWords } from './jobs';
import { shareSaveLevel, shareSaveWords } from './share/saveWords';
import { T } from './text';

test('full detail says what it waits for or how long it has run, never a frozen percentage', () => {
  assert.equal(detailWords(null, 0), null);
  assert.equal(detailWords({ id: 'a', progress: 0, step: 'waiting', waitingFor: 'edit' }, 0)!.word, T.detailWaitingEdit);
  assert.equal(detailWords({ id: 'a', progress: 0, step: 'waiting', waitingFor: 'export' }, 0)!.word, T.detailWaitingExport);
  assert.equal(detailWords({ id: 'a', progress: 0, step: 'waiting', waitingFor: null }, 0)!.word, T.detailWaiting);
  const developing = detailWords({ id: 'a', progress: 0.1, step: 'developing', startedAt: 1_000 }, 43_400)!;
  assert.equal(developing.state, 'developing');
  assert.match(developing.word, /42 s/);
  assert.match(detailWords({ id: 'a', progress: 0.4, step: 'staging', startedAt: 0 }, 5_000)!.word, /5 s/);
  assert.equal(detailWords({ id: 'a', progress: 0, step: 'failed', message: 'msgDetailTimedOut' }, 0)!.word, T.detailTimedOut);
  assert.equal(detailWords({ id: 'a', progress: 0, step: 'failed', message: 'msgDetailFailed' }, 0)!.state, 'failed');
});

test('zoomed past the review picture, the screen says it is enlarged until every visible tile of full detail has landed', () => {
  assert.equal(screenWords({ zoomedPast: false, covered: false, reviewEdge: 2560 }), null);
  assert.match(screenWords({ zoomedPast: true, covered: false, reviewEdge: 2560 })!, /2,?560 px/);
  assert.equal(screenWords({ zoomedPast: true, covered: true, reviewEdge: 2560 }), T.screenFullDetail);
});

test('detail is needed sooner on a high-density screen (the owner: 59% of an 8,256 px frame on a 150% screen)', () => {
  const ratio = 1350 / 8256;
  const scale = 0.59 / ratio;
  assert.equal(needsDetail(scale, ratio, 2560, 8256, 1.5), true);
  assert.equal(needsDetail(1, ratio, 2560, 8256, 1.5), false, 'Fit needs about 2,025 device px: the review picture holds 2,560');
  // 30% on a 100% screen is covered by the review picture; on a 200% screen it is not.
  assert.equal(needsDetail(0.3 / ratio, ratio, 2560, 8256, 1), false);
  assert.equal(needsDetail(0.3 / ratio, ratio, 2560, 8256, 2), true);
});

test('a save says where it went: the folder in the desktop app, else the browser\'s or the system\'s Downloads', () => {
  const folder = 'D:\\Pictures\\InFlight Exports\\2026-11-30 14.12.05';
  assert.equal(savedWhereWords([{ where: 'folder', folder }], true), `Saved 1 file to ${folder}`);
  assert.equal(savedWhereWords([{ where: 'folder', folder }, { where: 'folder', folder }], true), `Saved 2 files to ${folder}`);
  assert.equal(savedWhereWords([{ where: 'downloads' }], false), T.savedToBrowserOne);
  assert.match(savedWhereWords([{ where: 'downloads' }, { where: 'downloads' }], false), /2 files to your browser's Downloads/);
  assert.equal(savedWhereWords([{ where: 'downloads' }], true), T.savedToDownloadsOne);
});

test('a running job says what it is doing: waiting for what, or the step and the photo', () => {
  const base = { status: 'running' as const, done: 3, total: 20, currentName: 'DSC_0412.NEF' };
  assert.deepEqual(runningStatus({ ...base, step: 'waiting', waitingFor: 'detail' }), { state: 'waiting', status: `3 of 20 · ${T.jobWaitingDetail}` });
  assert.equal(runningStatus({ ...base, step: 'developing', waitingFor: null }).status, '3 of 20 · developing DSC_0412.NEF');
  assert.equal(runningStatus({ ...base, step: 'saving', waitingFor: null }).status, '3 of 20 · saving DSC_0412.NEF');
  assert.equal(runningStatus({ ...base, step: null, waitingFor: null }).status, '3 of 20');
  assert.equal(runningStatus({ ...base, status: 'paused', step: null, waitingFor: null }).state, 'waiting');
});

const exportJob = (patch: Partial<V3Job>): V3Job => ({
  id: 'j1', kind: 'export', name: 'Share · 1 photo', status: 'done', done: 1, total: 1, currentId: null, currentName: null, startedAt: 1,
  endedAt: 2, failed: [], held: [], files: [], originalsUntouched: true, seen: false, ...patch,
});
const snapshotOf = (jobs: V3Job[]) => ({ jobs, photos: [], counts: { total: 0, measured: 0, arriving: 0, unreadable: 0, picks: 0, edited: 0 } }) as unknown as V3Snapshot;

test('an export receipt names its files and where they went; a save that failed says "Could not be saved"', () => {
  const file = { id: 'p', format: 'full' as const, name: 'DSC_0412-inflight.jpg', width: 8256, height: 5504, fit: 'whole' as const, where: 'downloads' as const };
  const { receipts } = contractJobs(snapshotOf([exportJob({ files: [file] })]));
  assert.equal(receipts[0].summary, T.savedToBrowserOne);
  assert.deepEqual(receipts[0].files, [{ name: 'DSC_0412-inflight.jpg' }]);
  assert.ok(receipts[0].notes.includes(T.savedBrowserHint), 'the browser build says how to find its downloads');
  const failed = contractJobs(snapshotOf([exportJob({ status: 'failed', failed: [{ id: 'p', name: 'DSC_0412.NEF', message: 'unknownKey' }] })])).receipts[0];
  assert.equal(failed.summary, T.savedNothing);
  assert.equal(failed.items[0].reason, T.receiptCouldNotSave);
});

test('a running export moves inside one large photo (part of the current item), never stuck at 0%', () => {
  const { jobs } = contractJobs(snapshotOf([exportJob({ status: 'running', done: 0, total: 1, part: 0.3, step: 'editing', currentName: 'a.NEF' })]));
  assert.equal(jobs[0].done, 0.3);
  assert.match(jobs[0].status, /editing a\.NEF/);
});

test('Share no longer says "Saved 0 files" for a file still being saved in Jobs', () => {
  const inJob = { saved: 0, inJob: 1, failed: [] };
  assert.equal(shareSaveLevel(inJob), 'info');
  assert.doesNotMatch(shareSaveWords(inJob, false, false), /Saved 0/);
  assert.match(shareSaveWords(inJob, false, false), /receipt says where the file went/);
  const saved = { saved: 2, inJob: 0, failed: [], files: [{ where: 'downloads' as const }, { where: 'downloads' as const }] };
  assert.match(shareSaveWords(saved, false, false), /2 files to your browser's Downloads/);
  assert.equal(shareSaveLevel(saved), 'done');
  assert.equal(shareSaveWords({ saved: 0, inJob: 0, failed: [] }, false, false), T.savedNothing);
});

test('saving in a folder never overwrites: a taken name gets a number, and the run folder name is valid on Windows', () => {
  assert.equal(numberedName('a.jpg', 1), 'a.jpg');
  assert.equal(numberedName('a.jpg', 2), 'a (2).jpg');
  assert.equal(numberedName('noext', 3), 'noext (3)');
  const name = runFolderName(new Date(2026, 10, 30, 14, 12, 5));
  assert.equal(name, '2026-11-30 14.12.05');
  assert.doesNotMatch(name, /[<>:"/\\|?*]/);
});
