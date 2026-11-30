/**
 * How the processor's cores are shared between what InFlight does at once (pure; coreBudget.test.ts).
 *
 * The owner's rule (30 Nov 2026): on a 16-core machine importing 160 photos while the person edits and exports, keep a
 * few cores free for what is on the screen, give the import 10 and the editing and export 4. Three lanes:
 *
 * - screen reserve: the page's own thread, the compositor and the browser. No background work is ever sized into it:
 *   2 cores from 8 cores up, 1 below.
 * - foreground: edit renders, the 100% detail, exports (the two edit lanes and their tone helpers): a quarter of the
 *   cores, rounded to the nearest whole core with halves rounded up (Math.round: 10 → 2.5 → 3, 6 → 1.5 → 2), at least 1.
 * - import: measuring new photos and the pipeline that runs ahead of the person: what is left, at least 1.
 *
 * Borrowing: with nothing importing, the foreground takes the import's share too; with nothing being edited or exported,
 * the import takes the foreground's share. The screen reserve is never lent. With nothing running at all the balanced
 * split is given, so the first job of either kind starts sane. Lanes are re-sized at job boundaries by the caller; a
 * running job is never stopped to shrink a lane.
 *
 * On a machine too small to split (2 cores or fewer) every busy lane still gets one thread and the lanes share cores;
 * `shared` says so. A phone or a device that says it has 4 GB or less imports on at most LOW_MEMORY_IMPORT threads (each
 * measure decodes a picture), as V2's limitsForDevice (src/core/engineScheduler.ts) holds low-memory devices back.
 *
 * The core count is what the platform reports. Browsers may report fewer than the machine has (WebKit reports at most 8,
 * so a 10-core Mac counts as 8 in Safari): the budget then follows the smaller number, never a guess. The desktop app
 * counts the cores itself (src-tauri resource_sample.rs), so the macOS app, whose web view is WebKit, is not capped.
 * Unknown counts as UNKNOWN_CORES.
 */

export interface CoreActivity {
  /** Photos are being measured, or the pipeline still has work for them. */
  importing: boolean;
  /** A photo is on screen in Edit, or edits are being analysed or rendered. */
  editing: boolean;
  /** An export is running. */
  exporting: boolean;
}

export interface CoreBudgetInput {
  /** The desktop app's own count, else navigator.hardwareConcurrency (undefined when the platform does not say). */
  cores?: number;
  /** navigator.deviceMemory in GB, when known (Chromium caps it at 8). */
  deviceMemoryGB?: number;
  /** A phone or tablet. */
  mobile?: boolean;
  activity: CoreActivity;
}

export interface CoreBudget {
  /** The cores counted: the reported number, or UNKNOWN_CORES. */
  cores: number;
  /** Kept for the screen; never used by background work. */
  reserve: number;
  /** Threads for edit renders, the 100% detail and exports. 0 when nothing is edited or exported and import borrowed it. */
  foreground: number;
  /** Threads for measuring and the pipeline. 0 when nothing imports and the foreground borrowed it. */
  import: number;
  /** Too few cores to split: the lanes share threads (reserve + foreground + import > cores). */
  shared: boolean;
}

/** Cores assumed when the platform does not say (a cautious laptop). */
export const UNKNOWN_CORES = 4;
/** The foreground's share of the cores while the import runs beside it. */
export const FOREGROUND_SHARE = 0.25;
/** The most import threads on a phone or a device with 4 GB or less. */
export const LOW_MEMORY_IMPORT = 2;
/** Edit lanes (the two editWorker.ts instances) that are themselves foreground threads. */
export const EDIT_LANES = 2;
/** At most this many tone helpers per edit lane, whatever the machine. */
export const MAX_TONE_HELPERS = 3;
/**
 * At most this many measure workers, whatever the machine: each holds a decoded preview while it measures. The rest of
 * the import lane goes to the pipeline (`pipelineWorkers`).
 */
export const MAX_MEASURE_WORKERS = 8;

export function coreBudget(input: CoreBudgetInput): CoreBudget {
  const reported = input.cores;
  const cores = typeof reported === 'number' && Number.isFinite(reported) && reported >= 1 ? Math.floor(reported) : UNKNOWN_CORES;
  const reserve = cores >= 8 ? 2 : 1;
  const usable = Math.max(1, cores - reserve);
  const { importing, editing, exporting } = input.activity;
  const busyForeground = editing || exporting;
  let foreground: number;
  let importLane: number;
  if (busyForeground && !importing) {
    foreground = usable;
    importLane = 0;
  } else if (importing && !busyForeground) {
    foreground = 0;
    importLane = usable;
  } else {
    foreground = Math.min(usable, Math.max(1, Math.round(cores * FOREGROUND_SHARE)));
    importLane = Math.max(1, usable - foreground);
  }
  const lowMemory = input.mobile === true || (typeof input.deviceMemoryGB === 'number' && input.deviceMemoryGB > 0 && input.deviceMemoryGB <= 4);
  if (lowMemory) importLane = Math.min(importLane, LOW_MEMORY_IMPORT);
  return { cores, reserve, foreground, import: importLane, shared: reserve + foreground + importLane > cores };
}

/**
 * Measure workers: the import lane, at most MAX_MEASURE_WORKERS, at least one (a photo added while nothing imports still
 * gets measured).
 */
export const measureWorkers = (budget: CoreBudget): number => Math.max(1, Math.min(MAX_MEASURE_WORKERS, budget.import));

/**
 * Pipeline tasks at once: what the measure workers leave of the import lane, at least one so it never stalls. `measuring`
 * is the measure workers busy now; while `queued` photos still wait to be measured, the workers they will take are held
 * back too, so a measure that has just finished never lends its core to the pipeline before the next one starts.
 */
export const pipelineWorkers = (budget: CoreBudget, measuring: number, queued = 0): number => {
  const busy = Math.max(0, Math.floor(measuring));
  const held = queued > 0 ? Math.max(busy, Math.min(measureWorkers(budget), busy + Math.floor(queued))) : busy;
  return Math.max(1, budget.import - held);
};

/** The two edit lanes (engine.ts): the foreground one renders what is on screen, the background one analyses and exports. */
export type EditLane = 'foreground' | 'background';

/**
 * Tone helpers for one edit lane: the foreground share less the two edit lanes themselves, given to the lane that uses
 * them, at most MAX_TONE_HELPERS each. Only the foreground lane's renders tone on helpers; the background lane gets half
 * of them only while an export runs (an export's work there), otherwise none. 16 cores while importing and editing:
 * 4 = 2 lanes + 2 helpers for the foreground lane; exporting too: 1 helper each.
 */
export const toneHelpersFor = (budget: CoreBudget, lane: EditLane, exporting: boolean): number => {
  const spare = Math.max(0, budget.foreground - EDIT_LANES);
  const share = !exporting ? (lane === 'foreground' ? spare : 0) : lane === 'foreground' ? Math.ceil(spare / 2) : Math.floor(spare / 2);
  return Math.min(MAX_TONE_HELPERS, share);
};

export const sameBudget = (a: CoreBudget | null, b: CoreBudget | null): boolean =>
  !!a && !!b && a.cores === b.cores && a.reserve === b.reserve && a.foreground === b.foreground && a.import === b.import && a.shared === b.shared;
