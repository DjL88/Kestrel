import assert from 'node:assert/strict';
import test from 'node:test';
import { createOriginalChecks } from './originalChecks';
import { applyOriginalCheck, isFingerprintPending, type PendingObservation } from '../../core/pendingFingerprint';
import { createEmptyProject } from '../../core/projects';
import type { CullingState, ImportIdentity, PhotoFrame } from '../../core/types';

const SHA = 'f'.repeat(64);
const identity: ImportIdentity = { size: 100, lastModified: 7, headSha256: 'e'.repeat(64) };
const pending = (id: string): PhotoFrame => ({
  id, stableKey: id, filename: `${id}.NEF`, exif: {}, sequenceIndex: 1, decision: 'unreviewed', burstGroupId: null,
  burstIndex: 1, burstCount: 1, isDemo: false, sourceKind: 'file', fingerprintPending: true, importIdentity: identity,
});
const seen = (extra: Partial<PendingObservation> = {}): PendingObservation => ({
  size: 100, lastModified: 7, headSha256: identity.headSha256, sha256: SHA, sizeAfter: 100, lastModifiedAfter: 7, ...extra,
});

function harness(observe: (key: string) => Promise<PendingObservation | null>) {
  let state: CullingState = { ...createEmptyProject('p', 'Shoot'), frames: [pending('a'), pending('b')] };
  const reads: string[] = [];
  const checks = createOriginalChecks({
    pendingFor: (key) => {
      const frame = state.frames.find((f) => f.stableKey === key && isFingerprintPending(f) && !f.originalMismatch);
      return frame?.importIdentity ?? null;
    },
    observe: (key) => { reads.push(key); return observe(key); },
    apply: (key, id, outcome) => { state = applyOriginalCheck(state, key, id, outcome); },
  });
  return { checks, reads, state: () => state };
}

test('ensureFingerprint checks a photo at once and shares a check already running, never reading twice', async () => {
  const h = harness(async () => seen());
  const [first, second] = await Promise.all([h.checks.ensure('a'), h.checks.ensure('a')]);
  assert.equal(first, 'checked');
  assert.equal(second, 'checked');
  assert.deepEqual(h.reads, ['a']);
  assert.equal(h.state().frames[0].originalSha256, SHA);
  assert.equal(isFingerprintPending(h.state().frames[1]), true, 'other photos are untouched');
  assert.equal(await h.checks.ensure('a'), 'not-pending', 'a checked photo is not read again');
  assert.deepEqual(h.reads, ['a']);
});

test('a file changed after it was added is marked changed, never accepted', async () => {
  const h = harness(async () => seen({ headSha256: '0'.repeat(64) }));
  assert.equal(await h.checks.ensure('b'), 'changed');
  assert.equal(h.state().frames[1].originalMismatch, true);
  assert.equal(h.state().frames[1].originalSha256, undefined);
});

test('an unreadable original stays pending; a whole read elsewhere can still settle it without another read', async () => {
  const h = harness(async () => { throw new Error('drive asleep'); });
  assert.equal(await h.checks.ensure('a'), 'unreadable');
  assert.equal(isFingerprintPending(h.state().frames[0]), true);
  h.checks.offer('a', identity, SHA);
  assert.equal(h.state().frames[0].originalSha256, SHA);
  h.checks.offer('b', { ...identity, headSha256: '1'.repeat(64) }, SHA);
  assert.equal(isFingerprintPending(h.state().frames[1]), true, 'an offer for other first bytes is ignored');
});

test('each read says when it starts and how it ended, once, so a tile never claims a check nothing is doing', async () => {
  let state: CullingState = { ...createEmptyProject('p', 'Shoot'), frames: [pending('a'), pending('b')] };
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const checks = createOriginalChecks({
    pendingFor: (key) => state.frames.find((f) => f.stableKey === key && isFingerprintPending(f))?.importIdentity ?? null,
    observe: async (key) => { if (key === 'b') return null; await gate; return seen(); },
    apply: (key, id, outcome) => { state = applyOriginalCheck(state, key, id, outcome); },
    started: (key) => events.push(`start ${key}`),
    settled: (key, result) => events.push(`${result} ${key}`),
  });
  const a = checks.ensure('a');
  const again = checks.ensure('a');
  assert.equal(checks.isRunning('a'), true);
  assert.equal(await checks.ensure('b'), 'unreadable');
  release();
  await Promise.all([a, again]);
  assert.equal(checks.isRunning('a'), false);
  assert.deepEqual(events, ['start a', 'start b', 'unreadable b', 'checked a']);
});
