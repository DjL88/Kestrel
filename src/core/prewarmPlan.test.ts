import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELD_FULL_DEVELOP_MB, HELD_HALF_DEVELOP_MB, MAX_PREWARM, prewarmLimit, prewarmOrder } from './prewarmPlan';

const base = { enabled: true, picked: 0, memoryBudgetMB: 4096, phone: false, battery: null };

test('limit: off, after the person picks, on a phone without power, and by memory', () => {
  assert.deepEqual(prewarmLimit({ ...base, enabled: false }), { limit: 0, blocked: 'off' });
  assert.deepEqual(prewarmLimit({ ...base, picked: 3 }), { limit: 0, blocked: 'picked' });
  assert.deepEqual(prewarmLimit({ ...base, phone: true }), { limit: 0, blocked: 'battery' });
  assert.deepEqual(prewarmLimit({ ...base, phone: true, battery: { charging: false, level: 0.3 } }), { limit: 0, blocked: 'battery' });
  assert.equal(prewarmLimit({ ...base, phone: true, battery: { charging: true, level: 0.1 } }).blocked, null);
  assert.equal(prewarmLimit({ ...base, phone: true, battery: { charging: false, level: 0.8 } }).blocked, null);
  assert.deepEqual(prewarmLimit({ ...base, memoryBudgetMB: 100 }), { limit: 0, blocked: 'memory' });
  assert.equal(prewarmLimit({ ...base, memoryBudgetMB: HELD_HALF_DEVELOP_MB * 2 * 3 }).limit, 3);
  assert.equal(prewarmLimit({ ...base, memoryBudgetMB: 1_000_000 }).limit, MAX_PREWARM);
});

test('order: what "Edit N picks" would choose, Best first then Good, by score; never one held for review', () => {
  const candidates = [
    { id: 'a', tier: 'good' as const, score: 0.9 }, { id: 'b', tier: 'best' as const, score: 0.5 },
    { id: 'c', tier: 'best' as const, score: 0.7 }, { id: 'd', tier: 'review' as const, score: 0.99 }, { id: 'e', tier: 'good' as const, score: 0.95 },
  ];
  assert.deepEqual(prewarmOrder(['a', 'b', 'c', 'd', 'e'], candidates, 10), ['c', 'b', 'e', 'a']);
  assert.deepEqual(prewarmOrder(['a', 'b', 'c'], candidates, 2), ['c', 'b']);
  assert.deepEqual(prewarmOrder(['a'], candidates, 0), []);
  assert.deepEqual(prewarmOrder(['zz'], candidates, 5), []);
});

test('the desktop app holds a full-size develop per photo, so fewer fit in the same memory', () => {
  const budget = 6_000;
  const browser = prewarmLimit({ ...base, memoryBudgetMB: budget }).limit;
  const desktop = prewarmLimit({ ...base, memoryBudgetMB: budget, heldMBPerPhoto: HELD_FULL_DEVELOP_MB }).limit;
  assert.equal(desktop, Math.floor((budget * 0.5) / HELD_FULL_DEVELOP_MB));
  assert.ok(desktop < browser);
  assert.deepEqual(prewarmLimit({ ...base, memoryBudgetMB: 400, heldMBPerPhoto: HELD_FULL_DEVELOP_MB }), { limit: 0, blocked: 'memory' });
});
