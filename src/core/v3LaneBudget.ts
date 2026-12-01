/**
 * How many full-size RAW develops and edit workers V3 could run side by side on this machine, from its cores, the
 * memory free and the platform. Pure arithmetic, so the same answer on every platform for the same facts.
 *
 * Informational for now: the engine records the figure (a user-timing mark) but still develops one RAW at a time under
 * its one lock. Lifting that lock is a separate change, and it will use this budget.
 *
 * The per-job memory costs are estimates for a 45 MP RAW, not measurements on every camera:
 * - WebAssembly full develop: about 1.5 GB (file bytes, sensor data and the 16-bit picture all inside one heap);
 * - WebAssembly half-size develop: about 1.2 GB;
 * - native (desktop) full develop: about 1.0 GB, assumed (the decoder frees the sensor data before the picture is sent);
 * - an edit worker's working copy and stages: about 0.3 GB;
 * - an export: about 0.8 GB;
 * - and 768 MB is always kept for the interface itself.
 */

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const LANE_COSTS = {
  wasmFull: 1.5 * GB,
  wasmHalf: 1.2 * GB,
  nativeFull: 1.0 * GB,
  edit: 0.3 * GB,
  export: 0.8 * GB,
  uiReserve: 768 * MB,
} as const;

/** desktop: the app with the native decoder; browser: a desktop browser (WebAssembly); phone: phone or tablet. */
export type LanePlatform = 'desktop' | 'browser' | 'phone';

export interface LaneFacts {
  platform: LanePlatform;
  /** Logical cores (navigator.hardwareConcurrency); unknown counts as 4. */
  cores?: number | null;
  /** Memory free now, in bytes, when the platform says; unknown means the budget stays at the safe minimum. */
  freeMemoryBytes?: number | null;
  /** Half-size develops (only the browser has a cost for them so far). */
  half?: boolean;
}

export interface LaneBudget {
  /** Full-size develops that fit side by side (at least 1: one develop always runs, as today). */
  developSlots: number;
  /** Edit workers that fit beside them (at least 1). */
  editWorkers: number;
  /** Exports that fit side by side (at least 1). */
  exportSlots: number;
  /** Memory one develop is assumed to take here. */
  developCost: number;
  /** False when free memory was unknown: the figures are then the safe minimum, not a measurement. */
  memoryKnown: boolean;
  /** True when even one develop plus one edit worker is more than the memory free (it still runs, one at a time). */
  tight: boolean;
}

const whole = (value: number) => (Number.isFinite(value) ? Math.floor(value) : 0);
const clampInt = (value: number, low: number, high: number) => Math.max(low, Math.min(high, whole(value)));

/** The develop cost on this platform: native on desktop, WebAssembly elsewhere. */
export function developCostFor(platform: LanePlatform, half = false): number {
  if (platform === 'desktop') return LANE_COSTS.nativeFull;
  return half ? LANE_COSTS.wasmHalf : LANE_COSTS.wasmFull;
}

export function laneBudget(facts: LaneFacts): LaneBudget {
  const cores = facts.cores && Number.isFinite(facts.cores) && facts.cores > 0 ? Math.floor(facts.cores) : 4;
  const developCost = developCostFor(facts.platform, facts.half === true);
  const free = facts.freeMemoryBytes;
  const memoryKnown = typeof free === 'number' && Number.isFinite(free) && free >= 0;
  if (!memoryKnown) {
    return { developSlots: 1, editWorkers: 1, exportSlots: 1, developCost, memoryKnown: false, tight: false };
  }
  const usable = Math.max(0, (free as number) - LANE_COSTS.uiReserve);
  const tight = usable < developCost + LANE_COSTS.edit;

  // A native develop already spreads over every core (rayon), so a second one side by side only helps on a big machine;
  // a WebAssembly develop runs on one core, so more of them help up to half the cores. A phone keeps one.
  const coreCap = facts.platform === 'phone' ? 1 : facts.platform === 'desktop' ? (cores >= 12 ? 2 : 1) : Math.min(4, Math.max(1, Math.floor(cores / 2)));
  const developSlots = clampInt(usable / (developCost + LANE_COSTS.edit), 1, coreCap);

  const left = usable - developSlots * developCost;
  const editCap = facts.platform === 'phone' ? 1 : Math.min(4, Math.max(1, cores - developSlots));
  const editWorkers = clampInt(left / LANE_COSTS.edit, 1, editCap);

  const exportCap = facts.platform === 'phone' ? 1 : 2;
  const exportSlots = clampInt(usable / (developCost + LANE_COSTS.export), 1, exportCap);

  return { developSlots, editWorkers, exportSlots, developCost, memoryKnown: true, tight };
}
