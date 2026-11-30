import assert from 'node:assert/strict';
import test from 'node:test';
import type { V3EditStatus } from '../contract';
import { editReceipt, endJob, importReceipt, KEEP_FINISHED_JOBS, newJob, trimJobs } from './jobs';

test('an import receipt names every file that could not be opened, and ends when all are read', () => {
  const job = newJob('j1', 'import', null, 3, 0);
  const reading = importReceipt(job, [
    { id: 'a', name: 'A.NEF', stage: 'measured', problem: null },
    { id: 'b', name: 'B.CR3', stage: 'arriving', problem: null },
    { id: 'c', name: 'C.XYZ', stage: 'unreadable', problem: 'problemUnsupportedFormat' },
  ], 10);
  assert.equal(reading.status, 'running');
  assert.equal(reading.done, 2);
  assert.deepEqual(reading.failed, [{ id: 'c', name: 'C.XYZ', message: 'problemUnsupportedFormat' }]);
  assert.equal(reading.originalsUntouched, true);
  const read = importReceipt(reading, [
    { id: 'a', name: 'A.NEF', stage: 'measured', problem: null },
    { id: 'b', name: 'B.CR3', stage: 'measured', problem: null },
    { id: 'c', name: 'C.XYZ', stage: 'unreadable', problem: 'problemUnsupportedFormat' },
  ], 20);
  assert.equal(read.status, 'done');
  assert.equal(read.endedAt, 20);
});

const photo = (id: string, status: V3EditStatus, message: string | null = null) => ({
  id, name: `${id}.NEF`, edit: { status, message } as never,
});

test('editing your best: progress, the photo being edited, held photos and failures, by name', () => {
  const job = newJob('j2', 'edit-best', null, 4, 0);
  const mid = editReceipt(job, [photo('a', 'ready'), photo('b', 'developing'), photo('c', 'left-as-shot'), photo('d', 'queued')], 5);
  assert.equal(mid.status, 'running');
  assert.equal(mid.done, 2);
  assert.equal(mid.currentName, 'b.NEF');
  assert.deepEqual(mid.held, [{ id: 'c', name: 'c.NEF' }]);
  const end = editReceipt(mid, [photo('a', 'ready'), photo('b', 'failed', 'msgDevelopTimedOut'), photo('c', 'left-as-shot'), photo('d', 'ready')], 9);
  assert.equal(end.status, 'done');
  assert.deepEqual(end.failed, [{ id: 'b', name: 'b.NEF', message: 'msgDevelopTimedOut' }]);
  const stopped = editReceipt(job, [photo('a', 'ready'), photo('b', 'queued')], 3, true);
  assert.equal(stopped.status, 'stopped');
});

test('a job where every item failed says failed; a stopped one says stopped', () => {
  const job = { ...newJob('j3', 'export', 'Ceremony', 2, 0), failed: [{ id: 'a', name: 'a', message: 'x' }, { id: 'b', name: 'b', message: 'x' }] };
  assert.equal(endJob(job, 1, false).status, 'failed');
  assert.equal(endJob(job, 1, true).status, 'stopped');
  assert.equal(endJob({ ...job, failed: [] }, 1, false).status, 'done');
});

test('jobs are newest first and old receipts are let go, never running ones', () => {
  const jobs = Array.from({ length: KEEP_FINISHED_JOBS + 5 }, (_, i) => endJob(newJob(`f${i}`, 'import', null, 1, i), i + 1, false));
  const running = newJob('r', 'export', null, 1, -1);
  const kept = trimJobs([...jobs, running]);
  assert.equal(kept.length, KEEP_FINISHED_JOBS + 1);
  assert.equal(kept[0].id, `f${KEEP_FINISHED_JOBS + 4}`);
  assert.ok(kept.some((job) => job.id === 'r'));
});
