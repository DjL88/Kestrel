import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FOREGROUND_RESERVE_MIN_FREE_BYTES, foregroundReserve, IMPORT_SHARE_BESIDE_WORK, LANE_EXCEPTIONS, mayUseReserve, TIER, WORK, type Work,
} from './workPriority';
import { PRIORITY } from '../v3/engine/scheduler';
import { HEAVY } from '../v3/engine/heavyLock';
import { coreBudget } from './v3LaneBudget';

test('the owner\'s order, highest first: preview, edit, export, Auto Edit, import', () => {
  assert.deepEqual(Object.entries(TIER).sort((a, b) => a[1] - b[1]).map(([name]) => name), ['preview', 'edit', 'export', 'auto', 'import']);
});

test('a lane never serves a lower tier before a higher one, but for the change being made (a held slider stays instant)', () => {
  const laneWork = (Object.keys(WORK) as Work[]).filter((w) => 'lane' in WORK[w]).sort((a, b) => (WORK[a] as { lane: number }).lane - (WORK[b] as { lane: number }).lane);
  for (let i = 0; i < laneWork.length; i += 1) {
    for (let j = i + 1; j < laneWork.length; j += 1) {
      const [first, later] = [laneWork[i], laneWork[j]];
      if (WORK[first].tier <= WORK[later].tier) continue;
      assert.ok(LANE_EXCEPTIONS.some(([a, b]) => a === first && b === later), `${first} (tier ${WORK[first].tier}) is served before ${later} (tier ${WORK[later].tier})`);
    }
  }
  // An export before the pick queue's analyses (owner, 30 Nov 2026), both after everything in front of the person.
  assert.ok(PRIORITY.export < PRIORITY.analyse);
  assert.ok(PRIORITY.render < PRIORITY.tile && PRIORITY.tile < PRIORITY.export);
});

test('the edit lanes and the full-size lock read the one table', () => {
  for (const cls of Object.keys(PRIORITY) as (keyof typeof PRIORITY)[]) assert.equal(PRIORITY[cls], (WORK[cls] as { lane: number }).lane, cls);
  assert.deepEqual(HEAVY, {
    detail: WORK.heavyDetail.heavy, focusedEdit: WORK.heavyFocusedEdit.heavy, exportFile: WORK.heavyExportFile.heavy,
    backgroundEdit: WORK.heavyBackgroundEdit.heavy, sensorMeasure: WORK.heavySensorMeasure.heavy,
  });
  // The lock's order follows the tiers: the photo on screen, then an export file, then the pick queue, then the import.
  const heavyWork = [WORK.heavyDetail, WORK.heavyFocusedEdit, WORK.heavyExportFile, WORK.heavyBackgroundEdit, WORK.heavySensorMeasure];
  for (let i = 1; i < heavyWork.length; i += 1) {
    assert.ok(heavyWork[i].heavy > heavyWork[i - 1].heavy && heavyWork[i].tier >= heavyWork[i - 1].tier);
  }
  // The import's work is last.
  for (const w of ['measure', 'pipeline', 'prewarm', 'heavySensorMeasure'] as const) assert.equal(WORK[w].tier, TIER.import);
});

test('only the photo on screen and the change being made take the full-size lock\'s reserved slot', () => {
  assert.equal(mayUseReserve(TIER.preview), true);
  assert.equal(mayUseReserve(TIER.edit), true);
  assert.equal(mayUseReserve(TIER.export), false);
  assert.equal(mayUseReserve(TIER.auto), false);
  assert.equal(mayUseReserve(TIER.import), false);
});

test('the reserved slot: the desktop app\'s native develop with enough memory measured free, nowhere else', () => {
  const enough = FOREGROUND_RESERVE_MIN_FREE_BYTES;
  assert.equal(foregroundReserve({ route: 'native', freeMemoryBytes: enough }), 1);
  assert.equal(foregroundReserve({ route: 'native', freeMemoryBytes: enough - 1 }), 0, 'too little free');
  assert.equal(foregroundReserve({ route: 'native', freeMemoryBytes: null }), 0, 'not measured');
  assert.equal(foregroundReserve({ route: 'native', freeMemoryBytes: Number.NaN }), 0);
  assert.equal(foregroundReserve({ route: 'wasm', freeMemoryBytes: 64 * enough }), 0, 'a WebAssembly develop holds far more of the page');
  assert.equal(foregroundReserve({ route: 'native', mobile: true, freeMemoryBytes: 64 * enough }), 0, 'a phone keeps one at a time');
});

test('beside work in tiers 1-4 the import keeps a quarter of the usable cores, at least one, and the rest is the foreground\'s', () => {
  for (let cores = 1; cores <= 64; cores += 1) {
    const b = coreBudget({ cores, activity: { importing: true, editing: true, exporting: false } });
    const usable = Math.max(1, b.cores - b.reserve);
    assert.equal(b.import, Math.max(1, Math.round(usable * IMPORT_SHARE_BESIDE_WORK)), `${cores} cores`);
    assert.ok(b.foreground >= b.import || usable < 3, `${cores} cores: the foreground has at least the import's share`);
  }
});
