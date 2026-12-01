import assert from 'node:assert/strict';
import test from 'node:test';
import { developCostFor, LANE_COSTS, laneBudget } from './v3LaneBudget';

const GB = 1024 * 1024 * 1024;

test('unknown free memory keeps the safe minimum and says so', () => {
  for (const platform of ['desktop', 'browser', 'phone'] as const) {
    const budget = laneBudget({ platform, cores: 16, freeMemoryBytes: null });
    assert.equal(budget.memoryKnown, false);
    assert.equal(budget.developSlots, 1);
    assert.equal(budget.editWorkers, 1);
    assert.equal(budget.exportSlots, 1);
  }
});

test('the develop cost is native on desktop and WebAssembly elsewhere', () => {
  assert.equal(developCostFor('desktop'), LANE_COSTS.nativeFull);
  assert.equal(developCostFor('browser'), LANE_COSTS.wasmFull);
  assert.equal(developCostFor('browser', true), LANE_COSTS.wasmHalf);
  assert.equal(developCostFor('phone'), LANE_COSTS.wasmFull);
  assert.equal(LANE_COSTS.uiReserve, 768 * 1024 * 1024);
});

test('a desktop with plenty of memory: one native develop on a laptop, two on a big machine', () => {
  const laptop = laneBudget({ platform: 'desktop', cores: 8, freeMemoryBytes: 16 * GB });
  assert.equal(laptop.developSlots, 1);
  assert.equal(laptop.editWorkers, 4);
  assert.equal(laptop.tight, false);
  const big = laneBudget({ platform: 'desktop', cores: 24, freeMemoryBytes: 32 * GB });
  assert.equal(big.developSlots, 2);
  assert.equal(big.exportSlots, 2);
});

test('a browser runs single-core WebAssembly develops up to half the cores, as memory allows', () => {
  const roomy = laneBudget({ platform: 'browser', cores: 8, freeMemoryBytes: 16 * GB });
  assert.equal(roomy.developSlots, 4);
  // 4 GB free: (4 GB - 0.75 GB) / (1.5 + 0.3) GB = 1.8, so one develop.
  const modest = laneBudget({ platform: 'browser', cores: 8, freeMemoryBytes: 4 * GB });
  assert.equal(modest.developSlots, 1);
  assert.ok(modest.editWorkers >= 1);
});

test('low memory still allows one develop, marked tight', () => {
  const low = laneBudget({ platform: 'browser', cores: 8, freeMemoryBytes: 1.5 * GB });
  assert.equal(low.developSlots, 1);
  assert.equal(low.editWorkers, 1);
  assert.equal(low.tight, true);
  const none = laneBudget({ platform: 'desktop', cores: 8, freeMemoryBytes: 0 });
  assert.equal(none.developSlots, 1);
  assert.equal(none.tight, true);
});

test('a phone keeps one of each', () => {
  const phone = laneBudget({ platform: 'phone', cores: 8, freeMemoryBytes: 12 * GB });
  assert.deepEqual([phone.developSlots, phone.editWorkers, phone.exportSlots], [1, 1, 1]);
});

test('odd core counts are treated as unknown (4)', () => {
  const budget = laneBudget({ platform: 'browser', cores: Number.NaN, freeMemoryBytes: 64 * GB });
  assert.equal(budget.developSlots, 2);
});
