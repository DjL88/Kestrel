import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Job, V3Snapshot } from '../contract';
import { endJob, newJob } from '../engine/jobs';
import { contractJobs } from './jobs';

const snap = (jobs: V3Job[]) => ({ jobs }) as unknown as V3Snapshot;

test('a Share video runs in the Jobs bar under its own name, with its frames as progress', () => {
  const job = { ...newJob('j9', 'video', 'Video · DSC_1.NEF', 240, 0), done: 60 };
  const view = contractJobs(snap([job]));
  assert.equal(view.jobs.length, 1);
  assert.equal(view.jobs[0].title, 'Video · DSC_1.NEF');
  assert.equal(view.jobs[0].done, 60);
  assert.equal(view.jobs[0].total, 240);
});

test('a finished video says it was saved; a failed one says why, in words, never as a key', () => {
  const done = endJob({ ...newJob('j1', 'video', 'Video · A.jpg', 180, 0), saved: { count: 1, where: null } }, 1, false);
  const saved = contractJobs(snap([done])).receipts[0];
  assert.equal(saved.summary, 'Video saved. Originals untouched.');
  assert.equal(saved.failed, false);

  const failed = { ...endJob({ ...newJob('j2', 'video', 'Video · B.jpg', 1, 0), failed: [{ id: 'b', name: 'B.jpg', message: 'videoNoEncoder' }] }, 1, false) };
  const receipt = contractJobs(snap([failed])).receipts[0];
  assert.equal(receipt.failed, true);
  assert.equal(receipt.summary, 'This browser cannot make MP4 videos here.');
  assert.equal(receipt.items[0].reason, 'This browser cannot make MP4 videos here.');

  const stopped = endJob(newJob('j3', 'video', 'Video · C.jpg', 180, 0), 1, true);
  assert.equal(contractJobs(snap([stopped])).receipts[0].summary, 'Video stopped.');
});
