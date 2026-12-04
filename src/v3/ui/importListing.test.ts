import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jobsMarker, listingJob, overallPercent } from './jobs';
import { withLiveShoot } from './liveShootJob';
import { T } from './text';

test('no listing, no job', () => {
  assert.equal(listingJob(null), null);
});

test('a job shows the moment photos are chosen, before the whole is known', () => {
  const job = listingJob({ done: 0, total: 0 })!;
  assert.equal(job.title, T.jobListingTitle);
  assert.equal(job.state, 'running');
  assert.equal(job.status, T.jobListingStarted);
  assert.equal(job.total, 0, 'no made-up total');
  assert.equal(overallPercent([job]), null, 'an unknown size is not shown as a percentage');
});

test('once the whole is known, the count is said in words', () => {
  const job = listingJob({ done: 1200, total: 3112 })!;
  assert.equal(job.done, 1200);
  assert.equal(job.total, 3112);
  assert.match(job.status, /1[,.\s]?200/);
  assert.match(job.status, /3[,.\s]?112/);
});

test('the listing job joins the Jobs view, so the bar no longer says nothing is running', () => {
  const view = withLiveShoot({ running: [], receipts: [] }, listingJob({ done: 0, total: 0 }), []);
  assert.equal(view.running.length, 1);
  assert.equal(view.running[0].id, 'listing');
  assert.equal(jobsMarker(view, new Set()), null, 'no receipt is invented');
});
