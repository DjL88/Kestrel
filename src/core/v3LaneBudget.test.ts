import assert from 'node:assert/strict';
import test from 'node:test';
import {
  developCostFor, developPoolSize, FASTER_SAVES_MAX, LANE_COSTS, MEASURED_MEMORY_SHARE, laneBudget, PAGE_PEAK_ONE_DEVELOP, PAGE_PEAK_PER_EXTRA_DEVELOP, PAGE_PEAK_SHARE,
  coreBudget, LOW_MEMORY_IMPORT, MAX_MEASURE_WORKERS, measureWorkers, pipelineWorkers, sameBudget, toneHelpersFor, UNKNOWN_CORES, type CoreActivity,
} from './v3LaneBudget';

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

// ------------------------------------------------------------------ cores (coreBudget)

const ALL: CoreActivity = { importing: true, editing: true, exporting: true };
const lanes = (cores: number | undefined, activity: CoreActivity = ALL) => {
  const b = coreBudget({ cores, activity });
  return [b.reserve, b.foreground, b.import];
};

test('the owner\'s table: importing while editing and exporting', () => {
  assert.deepEqual(lanes(16), [2, 4, 10]);
  assert.deepEqual(lanes(10), [2, 3, 5]);
  assert.deepEqual(lanes(8), [2, 2, 4]);
  assert.deepEqual(lanes(4), [1, 1, 2]);
  assert.deepEqual(lanes(2), [1, 1, 1]);
});

test('rounding: the foreground is a quarter of the cores, halves rounded up, at least one', () => {
  assert.deepEqual(lanes(6), [1, 2, 3]); // 1.5 → 2
  assert.deepEqual(lanes(12), [2, 3, 7]);
  assert.deepEqual(lanes(14), [2, 4, 8]); // 3.5 → 4
  assert.deepEqual(lanes(32), [2, 8, 22]);
  assert.deepEqual(lanes(1), [1, 1, 1]);
});

test('never more threads than cores, unless the machine is too small to split (said as shared)', () => {
  for (let cores = 1; cores <= 64; cores += 1) {
    const b = coreBudget({ cores, activity: ALL });
    assert.ok(b.foreground >= 1 && b.import >= 1, `${cores}: every busy lane gets a thread`);
    assert.equal(b.shared, b.reserve + b.foreground + b.import > cores, `${cores}: shared says so`);
    if (cores >= 3) assert.equal(b.shared, false, `${cores}: no sharing from three cores`);
  }
  assert.equal(coreBudget({ cores: 2, activity: ALL }).shared, true);
});

test('the screen reserve: two from eight cores, one below, whatever is running', () => {
  for (const activity of [ALL, { importing: true, editing: false, exporting: false }, { importing: false, editing: true, exporting: false }]) {
    assert.equal(coreBudget({ cores: 16, activity }).reserve, 2);
    assert.equal(coreBudget({ cores: 8, activity }).reserve, 2);
    assert.equal(coreBudget({ cores: 7, activity }).reserve, 1);
    assert.equal(coreBudget({ cores: 4, activity }).reserve, 1);
  }
});

test('nothing importing: editing and exporting borrow the import share', () => {
  assert.deepEqual(lanes(16, { importing: false, editing: true, exporting: false }), [2, 14, 0]);
  assert.deepEqual(lanes(16, { importing: false, editing: false, exporting: true }), [2, 14, 0]);
  assert.deepEqual(lanes(8, { importing: false, editing: true, exporting: true }), [2, 6, 0]);
  assert.deepEqual(lanes(4, { importing: false, editing: true, exporting: false }), [1, 3, 0]);
});

test('not editing or exporting: the import borrows the foreground share, never the screen reserve', () => {
  assert.deepEqual(lanes(16, { importing: true, editing: false, exporting: false }), [2, 0, 14]);
  assert.deepEqual(lanes(10, { importing: true, editing: false, exporting: false }), [2, 0, 8]);
  assert.deepEqual(lanes(4, { importing: true, editing: false, exporting: false }), [1, 0, 3]);
});

test('idle: the balanced split, so the first job of either kind starts sane', () => {
  assert.deepEqual(lanes(16, { importing: false, editing: false, exporting: false }), [2, 4, 10]);
});

test('unknown or nonsense core counts count as UNKNOWN_CORES', () => {
  assert.equal(UNKNOWN_CORES, 4);
  for (const cores of [undefined, Number.NaN, 0, -3, Number.POSITIVE_INFINITY]) {
    const b = coreBudget({ cores, activity: ALL });
    assert.equal(b.cores, UNKNOWN_CORES);
    assert.deepEqual([b.reserve, b.foreground, b.import], [1, 1, 2]);
  }
  assert.equal(coreBudget({ cores: 9.7, activity: ALL }).cores, 9);
});

test('a phone or a small-memory device imports on at most LOW_MEMORY_IMPORT threads', () => {
  assert.equal(coreBudget({ cores: 8, mobile: true, activity: { importing: true, editing: false, exporting: false } }).import, LOW_MEMORY_IMPORT);
  assert.equal(coreBudget({ cores: 16, deviceMemoryGB: 4, activity: ALL }).import, LOW_MEMORY_IMPORT);
  // Chromium caps deviceMemory at 8, so 8 says nothing low.
  assert.equal(coreBudget({ cores: 16, deviceMemoryGB: 8, activity: ALL }).import, 10);
});

test('measure workers follow the import lane, at least one, at most MAX_MEASURE_WORKERS (the pipeline has the rest)', () => {
  assert.equal(MAX_MEASURE_WORKERS, 8);
  assert.equal(measureWorkers(coreBudget({ cores: 16, activity: ALL })), 8);
  assert.equal(measureWorkers(coreBudget({ cores: 8, activity: ALL })), 4);
  assert.equal(measureWorkers(coreBudget({ cores: 16, activity: { importing: true, editing: false, exporting: false } })), 8);
  assert.equal(measureWorkers(coreBudget({ cores: 16, activity: { importing: false, editing: true, exporting: false } })), 1);
});

test('the pipeline takes what the measure workers leave of the import lane, at least one', () => {
  const b = coreBudget({ cores: 16, activity: ALL });
  assert.equal(pipelineWorkers(b, 0), 10);
  assert.equal(pipelineWorkers(b, 6), 4);
  assert.equal(pipelineWorkers(b, measureWorkers(b)), 2); // 16 cores, all busy: 8 measuring + 2 pipeline = the 10
  assert.equal(pipelineWorkers(b, 10), 1);
  assert.equal(pipelineWorkers(b, 12), 1);
});

test('photos still waiting to be measured keep their measure workers: a finished measure never lends its core out', () => {
  const b = coreBudget({ cores: 16, activity: ALL });
  // One of eight measures finished and photos are queued: the next measure takes that worker, not the pipeline.
  assert.equal(pipelineWorkers(b, 7, 150), 2);
  assert.equal(pipelineWorkers(b, 0, 150), 2);
  // Fewer photos queued than free workers: only those are held back.
  assert.equal(pipelineWorkers(b, 5, 1), 4);
  // The queue empty: the measures still running are all that is held back.
  assert.equal(pipelineWorkers(b, 7, 0), 3);
  for (let busy = 0; busy <= measureWorkers(b); busy += 1) {
    for (const queued of [0, 1, 3, 200]) {
      const measuring = Math.max(busy, queued > 0 ? Math.min(measureWorkers(b), busy + queued) : 0);
      assert.ok(measuring + pipelineWorkers(b, busy, queued) <= b.import, `${busy} busy, ${queued} queued`);
    }
  }
});

test('tone helpers go to the lane that uses them: the foreground lane renders, the background lane only while exporting', () => {
  const helpers = (cores: number, activity: CoreActivity = ALL) => {
    const b = coreBudget({ cores, activity });
    return [toneHelpersFor(b, 'foreground', activity.exporting), toneHelpersFor(b, 'background', activity.exporting)];
  };
  const IMPORT_EDIT: CoreActivity = { importing: true, editing: true, exporting: false };
  // The owner's case: 4 foreground threads = the two edit lanes + 2 helpers, split while an export runs.
  assert.deepEqual(helpers(16), [1, 1]);
  assert.deepEqual(helpers(16, IMPORT_EDIT), [2, 0]);
  assert.deepEqual(helpers(10), [1, 0]);
  assert.deepEqual(helpers(8), [0, 0]);
  // Nothing importing: the borrowed cores, at most MAX_TONE_HELPERS each.
  assert.deepEqual(helpers(16, { importing: false, editing: true, exporting: false }), [3, 0]);
  assert.deepEqual(helpers(16, { importing: false, editing: true, exporting: true }), [3, 3]);
  assert.deepEqual(helpers(8, { importing: false, editing: true, exporting: false }), [3, 0]);
  assert.deepEqual(helpers(4, { importing: false, editing: true, exporting: false }), [1, 0]);
  assert.deepEqual(helpers(16, { importing: true, editing: false, exporting: false }), [0, 0]);
  // Never more than the foreground share: the two lanes and every helper together.
  for (let cores = 1; cores <= 64; cores += 1) {
    for (const exporting of [false, true]) {
      const b = coreBudget({ cores, activity: { importing: true, editing: true, exporting } });
      const used = 2 + toneHelpersFor(b, 'foreground', exporting) + toneHelpersFor(b, 'background', exporting);
      assert.ok(used <= Math.max(2, b.foreground), `${cores} cores: ${used} threads in a ${b.foreground}-thread share`);
    }
  }
});

test('sameBudget compares the lanes', () => {
  const a = coreBudget({ cores: 16, activity: ALL });
  assert.equal(sameBudget(a, coreBudget({ cores: 16, activity: ALL })), true);
  assert.equal(sameBudget(a, coreBudget({ cores: 16, activity: { importing: false, editing: true, exporting: false } })), false);
  assert.equal(sameBudget(null, a), false);
});

test('an export with nothing on screen to render takes every tone helper; with a render beside it they are shared', () => {
  const b = coreBudget({ cores: 16, activity: { importing: true, editing: true, exporting: true } });
  assert.deepEqual([toneHelpersFor(b, 'foreground', true), toneHelpersFor(b, 'background', true)], [1, 1]);
  assert.deepEqual([toneHelpersFor(b, 'foreground', true, false), toneHelpersFor(b, 'background', true, false)], [0, 2]);
  const alone = coreBudget({ cores: 10, activity: { importing: false, editing: false, exporting: true } });
  assert.deepEqual([toneHelpersFor(alone, 'foreground', true, false), toneHelpersFor(alone, 'background', true, false)], [0, 3]);
  // Never more threads than the foreground share: the two lanes and their helpers.
  for (let cores = 1; cores <= 32; cores += 1) {
    const x = coreBudget({ cores, activity: { importing: true, editing: false, exporting: true } });
    assert.ok(toneHelpersFor(x, 'background', true, false) <= Math.max(0, x.foreground - 2), `${cores}`);
  }
});

// ------------------------------------------------------------------ the develop pool (developPoolSize)

test('the develop pool: cores from the foreground lane, capped by memory, one when memory is unknown', () => {
  const exportAlone = (cores: number) => coreBudget({ cores, activity: { importing: false, editing: false, exporting: true } });
  // 4-core box, Chromium says 8 GB: it may be an 8 GB laptop, and one develop's measured page peak (4.87 GB) is already
  // more than half of 8 GB, so one develop; the cores would allow 3 (4 − reserve).
  const box = developPoolSize({ route: 'wasm', cores: 4, deviceMemoryGB: 8, budget: exportAlone(4) });
  assert.deepEqual([box.size, box.memoryCap, box.coreCap, box.memoryFrom], [1, 1, 3, 'device']);
  // A browser that says more (not Chromium, which stops at 8): 32 GB → half is 16 GB → 4.87 + 3 × 3.54 fits, the
  // browser's own cap (half the cores) gives 2 on 4 cores.
  assert.equal(developPoolSize({ route: 'wasm', cores: 4, deviceMemoryGB: 32, budget: exportAlone(4) }).size, 2);
  // Measured available memory (the desktop app): develops beside the first may use 80 % of it, each about 3.54 GB.
  // 4 GB available (of 16): 3.2 GB < 3.54, so one at a time; 6 GB: one more; 10 GB: two more.
  assert.equal(developPoolSize({ route: 'wasm', cores: 8, freeMemoryBytes: 4e9, budget: exportAlone(8) }).size, 1);
  assert.equal(developPoolSize({ route: 'wasm', cores: 8, freeMemoryBytes: 6e9, budget: exportAlone(8) }).size, 2);
  assert.equal(developPoolSize({ route: 'wasm', cores: 8, freeMemoryBytes: 10e9, budget: exportAlone(8) }).size, 3);
  // Unknown memory: one at a time, as before.
  assert.equal(developPoolSize({ route: 'wasm', cores: 16, budget: exportAlone(16) }).size, 1);
  // 4 GB device: one.
  assert.equal(developPoolSize({ route: 'wasm', cores: 8, deviceMemoryGB: 4, budget: exportAlone(8) }).size, 1);
  // Importing beside it on 4 cores: the foreground lane is one core, so one develop.
  const busy = coreBudget({ cores: 4, activity: { importing: true, editing: true, exporting: true } });
  assert.equal(developPoolSize({ route: 'wasm', cores: 4, deviceMemoryGB: 8, budget: busy }).size, 1);
  // 16 cores, 32 GB measured free: memory holds many, the browser's cap is 4 (half the cores, at most 4).
  assert.equal(developPoolSize({ route: 'wasm', cores: 16, freeMemoryBytes: 32 * GB, budget: exportAlone(16) }).size, 4);
  // 16 cores while importing: the owner's 4 edit/export cores.
  const owner = coreBudget({ cores: 16, activity: { importing: true, editing: true, exporting: true } });
  assert.equal(developPoolSize({ route: 'wasm', cores: 16, freeMemoryBytes: 32 * GB, budget: owner }).size, 4);
  // Native: each develop already uses every core: one on a laptop, two on 12 cores or more.
  assert.equal(developPoolSize({ route: 'native', cores: 10, freeMemoryBytes: 16 * GB, budget: exportAlone(10) }).size, 1);
  assert.equal(developPoolSize({ route: 'native', cores: 16, freeMemoryBytes: 32 * GB, budget: exportAlone(16) }).size, 2);
  // A phone keeps one.
  assert.equal(developPoolSize({ route: 'wasm', mobile: true, cores: 8, deviceMemoryGB: 8, budget: exportAlone(8) }).size, 1);
});

test('the develop pool never plans more develops than the memory holds at the measured peak', () => {
  for (const gb of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64]) {
    for (const cores of [2, 4, 8, 10, 16, 32]) {
      const budget = coreBudget({ cores, activity: { importing: false, editing: false, exporting: true } });
      const pool = developPoolSize({ route: 'wasm', cores, freeMemoryBytes: gb * GB, budget });
      if (pool.size > 1) assert.ok(pool.size * (LANE_COSTS.wasmFull + LANE_COSTS.edit) <= gb * GB - LANE_COSTS.uiReserve, `${gb} GB, ${cores} cores`);
      assert.ok(pool.size >= 1);
    }
  }
});

test('while the import lane works, the pipeline\'s own half-size develop is set aside before the pool is sized', () => {
  for (const gb of [2, 4, 6, 8, 12, 16, 32]) {
    for (const cores of [4, 8, 16]) {
      const budget = coreBudget({ cores, activity: { importing: true, editing: true, exporting: true } });
      const pool = developPoolSize({ route: 'wasm', cores, freeMemoryBytes: gb * GB, budget });
      if (pool.size > 1) {
        assert.ok(pool.size * (LANE_COSTS.wasmFull + LANE_COSTS.edit) + LANE_COSTS.wasmHalf <= gb * GB - LANE_COSTS.uiReserve, `${gb} GB, ${cores} cores`);
      }
    }
  }
});

test('more than one develop only while the page\'s measured peak fits in half of the memory', () => {
  for (const gb of [1, 2, 4, 8, 12, 16, 24, 32, 64]) {
    for (const cores of [4, 8, 10, 16]) {
      const budget = coreBudget({ cores, activity: { importing: false, editing: false, exporting: true } });
      const measured = developPoolSize({ route: 'wasm', cores, freeMemoryBytes: gb * GB, budget });
      assert.ok((measured.size - 1) * PAGE_PEAK_PER_EXTRA_DEVELOP <= MEASURED_MEMORY_SHARE * gb * GB, `measured ${gb} GB, ${cores} cores`);
      const reported = developPoolSize({ route: 'wasm', cores, deviceMemoryGB: gb, budget });
      if (reported.size > 1) {
        assert.ok(PAGE_PEAK_ONE_DEVELOP + (reported.size - 1) * PAGE_PEAK_PER_EXTRA_DEVELOP <= PAGE_PEAK_SHARE * gb * GB, `reported ${gb} GB, ${cores} cores`);
      }
    }
  }
  // Everything Chromium can report (at most 8) keeps one develop.
  for (const gb of [0.25, 0.5, 1, 2, 4, 8]) {
    assert.equal(developPoolSize({ route: 'wasm', cores: 16, deviceMemoryGB: gb, budget: coreBudget({ cores: 16, activity: { importing: false, editing: false, exporting: true } }) }).size, 1);
  }
});

test('Faster saves lets a browser use more develops at once; measured memory and phones are unchanged', () => {
  const exportAlone = (cores: number) => coreBudget({ cores, activity: { importing: false, editing: false, exporting: true } });
  // Off (the default): Chromium's 8 GB keeps one.
  assert.equal(developPoolSize({ route: 'wasm', cores: 10, deviceMemoryGB: 8, budget: exportAlone(10) }).size, 1);
  // On: up to FASTER_SAVES_MAX, within the cores and the browser's cap (half the cores).
  const on = developPoolSize({ route: 'wasm', cores: 10, deviceMemoryGB: 8, budget: exportAlone(10), fasterSaves: true });
  assert.deepEqual([on.size, on.memoryFrom], [FASTER_SAVES_MAX, 'setting']);
  assert.equal(developPoolSize({ route: 'wasm', cores: 4, deviceMemoryGB: 8, budget: exportAlone(4), fasterSaves: true }).size, 2);
  // Safari reports no memory at all: the setting still applies.
  assert.equal(developPoolSize({ route: 'wasm', cores: 8, budget: exportAlone(8), fasterSaves: true }).size, 3);
  // Importing beside it on 4 cores: the foreground lane is one core, so still one.
  const busy = coreBudget({ cores: 4, activity: { importing: true, editing: true, exporting: true } });
  assert.equal(developPoolSize({ route: 'wasm', cores: 4, deviceMemoryGB: 8, budget: busy, fasterSaves: true }).size, 1);
  // Measured free memory decides on its own (the desktop app), and a phone keeps one.
  assert.equal(developPoolSize({ route: 'wasm', cores: 8, freeMemoryBytes: 4e9, budget: exportAlone(8), fasterSaves: true }).size, 1);
  assert.equal(developPoolSize({ route: 'native', cores: 16, freeMemoryBytes: 32 * GB, budget: exportAlone(16), fasterSaves: true }).size, 2);
  assert.equal(developPoolSize({ route: 'wasm', mobile: true, cores: 8, deviceMemoryGB: 8, budget: exportAlone(8), fasterSaves: true }).size, 1);
});

test('measured memory: the pool follows what is available now, never takes more than 80 % of it, and counts its own develops', () => {
  const exportAlone = coreBudget({ cores: 16, activity: { importing: false, editing: false, exporting: true } });
  const at = (available: number, ownExtraBytes = 0) => developPoolSize({ route: 'wasm', cores: 16, freeMemoryBytes: available, budget: exportAlone, ownExtraBytes }).size;
  // Plenty free: the browser cap (half the cores, at most 4).
  assert.equal(at(20e9), 4);
  // Another app takes memory: fewer develops at once (slower, never out of memory)...
  assert.equal(at(8e9), 2);
  assert.equal(at(4e9), 1);
  // ...but the app's own running develops do not count against it: 2 extra running (7.08 GB held) with 4 GB still free
  // means 11.08 GB is really available to it, so it keeps 3.
  assert.equal(at(4e9, 2 * PAGE_PEAK_PER_EXTRA_DEVELOP), 3);
  // The rule itself, everywhere: extra develops × their cost ≤ 80 % of (available + own).
  for (let gb = 0; gb <= 64; gb += 0.5) {
    const size = at(gb * GB);
    assert.ok(size >= 1 && (size - 1) * PAGE_PEAK_PER_EXTRA_DEVELOP <= MEASURED_MEMORY_SHARE * gb * GB, `${gb} GB`);
  }
});
