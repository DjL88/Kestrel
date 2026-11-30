/**
 * Owner's report, 30 Nov: zoomed in, the dippers looked like the camera's embedded JPEG while the line under the photo
 * said "From the sensor · Refining detail · 0%" for minutes; and "I tried to export … I have no idea where it saved to".
 * These are the words that now say what is on screen and what full detail is doing.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { V3Job, V3Snapshot } from '../contract';
import { needsDetail } from './canvasView';
import { detailWords, screenWords } from './editStatus';
import { contractJobs, runningStatus } from './jobs';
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

test('a running job says what it is doing: waiting for what, or the step and the photo', () => {
  const base = { status: 'running' as const, done: 3, total: 20, currentName: 'DSC_0412.NEF' };
  assert.deepEqual(runningStatus({ ...base, step: 'waiting', waitingFor: 'detail' }), { state: 'waiting', status: `3 of 20 · ${T.jobWaitingDetail}` });
  assert.equal(runningStatus({ ...base, step: 'developing', waitingFor: null }).status, '3 of 20 · developing DSC_0412.NEF');
  assert.equal(runningStatus({ ...base, step: 'saving', waitingFor: null }).status, '3 of 20 · saving DSC_0412.NEF');
  assert.equal(runningStatus({ ...base, step: null, waitingFor: null }).status, '3 of 20');
  assert.equal(runningStatus({ ...base, status: 'paused', step: null, waitingFor: null }).state, 'paused');
});

const exportJob = (patch: Partial<V3Job>): V3Job => ({
  id: 'j1', kind: 'export', name: 'Share · 1 photo', status: 'done', done: 1, total: 1, currentId: null, currentName: null, startedAt: 1,
  endedAt: 2, failed: [], held: [], files: [], originalsUntouched: true, seen: false, ...patch,
});
const snapshotOf = (jobs: V3Job[]) => ({ jobs, photos: [], counts: { total: 0, measured: 0, arriving: 0, unreadable: 0, picks: 0, edited: 0 } }) as unknown as V3Snapshot;

test('a running export moves inside one large photo (part of the current item), never stuck at 0%', () => {
  const { jobs } = contractJobs(snapshotOf([exportJob({ status: 'running', done: 0, total: 1, part: 0.3, step: 'editing', currentName: 'a.NEF' })]));
  assert.equal(jobs[0].done, 0.3);
  assert.match(jobs[0].status, /editing a\.NEF/);
});
