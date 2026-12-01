/**
 * How many full-size RAW develops and edit workers V3 could run side by side on this machine, from its cores, the
 * memory free and the platform. Pure arithmetic, so the same answer on every platform for the same facts.
 *
 * Informational for now: the engine records the figure (a user-timing mark) but still develops one RAW at a time under
 * its one lock. Lifting that lock is a separate change, and it will use this budget.
 *
 * The per-job memory costs are for a 45 MP RAW, not measurements on every camera:
 * - WebAssembly full develop: 1,658,454,016 bytes (about 1.55 GiB), measured: the decoder's linear memory after
 *   developing the CC0 Nikon Z 8 lossless NEF (8,256 × 5,504), which is its peak, since WebAssembly memory never shrinks
 *   (file bytes, sensor data and the 16-bit picture all inside one heap);
 * - WebAssembly half-size develop: 1,294,925,824 bytes (about 1.21 GiB), measured the same way;
 * - native (desktop) full develop: about 1.0 GB, assumed (the decoder frees the sensor data before the picture is sent);
 * - an edit worker's working copy and stages: about 0.3 GB;
 * - an export: about 0.8 GB;
 * - and 768 MB is always kept for the interface itself.
 */

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const LANE_COSTS = {
  wasmFull: 1_658_454_016,
  wasmHalf: 1_294_925_824,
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

/*
 * V3's one budget (this file): `laneBudget` above says how many full-size develops, edit workers and exports fit in the
 * memory free; `coreBudget` below says how many threads each lane gets on the cores, with a reserve for the screen.
 * Both count unknown cores as 4. The engine reads only this file for both (src/v3/engine/engine.ts).
 */

// ------------------------------------------------------------------ cores: the screen reserve and the lanes

/**
 * How the processor's cores are shared between what InFlight does at once (pure; v3LaneBudget.test.ts).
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
 * of them while an export runs (the export's own denoise runs its tiles there), otherwise none. With an export and
 * nothing on screen to render (`rendering` false), the export's lane gets them all. 16 cores while importing and
 * editing: 4 = 2 lanes + 2 helpers for the foreground lane; exporting too: 1 helper each.
 */
export const toneHelpersFor = (budget: CoreBudget, lane: EditLane, exporting: boolean, rendering = true): number => {
  const spare = Math.max(0, budget.foreground - EDIT_LANES);
  const share = !exporting ? (lane === 'foreground' ? spare : 0)
    : !rendering ? (lane === 'background' ? spare : 0)
      : lane === 'foreground' ? Math.ceil(spare / 2) : Math.floor(spare / 2);
  return Math.min(MAX_TONE_HELPERS, share);
};

export const sameBudget = (a: CoreBudget | null, b: CoreBudget | null): boolean =>
  !!a && !!b && a.cores === b.cores && a.reserve === b.reserve && a.foreground === b.foreground && a.import === b.import && a.shared === b.shared;

// ------------------------------------------------------------------ the develop pool: both budgets together

/** Share of the browser's reported device memory a page may plan to use (deviceMemory is a floor, capped at 8 GB). */
export const DEVICE_MEMORY_SHARE = 0.6;

/**
 * The whole page's peak memory on a real batch, measured (1 Dec 2026): V3 in Chromium saving 8 copies of the CC0 Nikon Z 8
 * lossless NEF (45.7 MP), the summed resident memory of every browser process. One develop at a time: 4.87 GB; two side
 * by side: 8.41 GB. So each develop beside the first costs about 3.54 GB of real memory (the decoder's 1.66 GB heap, the
 * file and the 16-bit picture in transit, and the edit worker's export copies), about twice the decoder's own peak.
 */
export const PAGE_PEAK_ONE_DEVELOP = 4_870_000_000;
export const PAGE_PEAK_PER_EXTRA_DEVELOP = 3_540_000_000;
/** More than one develop only while the page's measured peak stays within this share of the memory. */
export const PAGE_PEAK_SHARE = 0.5;
/**
 * With measured available memory (the desktop app, re-measured every few seconds while work runs): develops beside the
 * first may use at most this share of it, leaving the rest as headroom for the system and other apps. Less memory free
 * means fewer develops at once, so work slows down rather than the computer running out of memory.
 */
export const MEASURED_MEMORY_SHARE = 0.8;

export interface DevelopPoolFacts {
  /** Where develops run: the desktop app's native decoder (every core per develop) or WebAssembly (one core each). */
  route: 'native' | 'wasm';
  /** A phone or tablet. */
  mobile?: boolean;
  cores?: number;
  /** Free memory the platform measured (the desktop app), in bytes. Preferred when known. */
  freeMemoryBytes?: number | null;
  /** navigator.deviceMemory in GB (a floor; Chromium says at most 8). Used when free memory is not measured. */
  deviceMemoryGB?: number;
  /** The core budget now (`coreBudget`): its foreground lane is the edit and export work these develops are part of. */
  budget: CoreBudget;
  /**
   * Settings › Faster saves (off by default): the person says this machine has the memory for more than one develop at
   * once, which a browser cannot tell (Chromium reports at most 8 GB). Only changes a browser's estimate: measured free
   * memory (the desktop app) always decides on its own.
   */
  fasterSaves?: boolean;
  /**
   * Memory this app's own develops beyond the first hold now (measured free memory already has them taken out), so the
   * pool does not shrink just because its own develops are running. 0 or missing when none run.
   */
  ownExtraBytes?: number;
}

/** With Faster saves on and no measured free memory: at most this many develops at once (about 3.5 GB more each). */
export const FASTER_SAVES_MAX = 3;

export interface DevelopPool {
  /** Full-size develops side by side: the smaller of what the memory holds and what the cores allow. */
  size: number;
  /** Develops the memory holds (`laneBudget`, at least 1). */
  memoryCap: number;
  /** Develops the cores allow: the foreground lane for WebAssembly (one core each); the memory budget's own cap natively. */
  coreCap: number;
  /** Where the memory figure came from: measured free memory, the browser's device memory, or unknown (then 1). */
  memoryFrom: 'measured' | 'device' | 'unknown' | 'setting';
}

/**
 * How many full-size RAW develops V3 runs side by side for exports and background edits (engine.ts sizes its develop
 * workers and its full-size lock from this). Each WebAssembly develop runs on one core and peaks at LANE_COSTS.wasmFull,
 * so the pool is the foreground lane's cores, capped by what the memory holds with the interface reserve, an edit
 * worker beside each develop (`laneBudget`) and, while the import lane works, the pipeline's own half-size develop. A native develop already uses every core, so there the memory budget's own
 * core cap applies (one, two on 12 cores or more). Unknown memory keeps one: never a guess that could thrash.
 */
export function developPoolSize(facts: DevelopPoolFacts): DevelopPool {
  const platform: LanePlatform = facts.route === 'native' ? 'desktop' : facts.mobile ? 'phone' : 'browser';
  const measured = typeof facts.freeMemoryBytes === 'number' && Number.isFinite(facts.freeMemoryBytes) && facts.freeMemoryBytes >= 0;
  const device = typeof facts.deviceMemoryGB === 'number' && Number.isFinite(facts.deviceMemoryGB) && facts.deviceMemoryGB > 0;
  const planned = measured ? facts.freeMemoryBytes as number : device ? (facts.deviceMemoryGB as number) * GB * DEVICE_MEMORY_SHARE : null;
  // While the import lane works, its pipeline may develop one half-size picture of its own on the decoder's background
  // worker (src/providers/rawDevelopPool.ts): that memory is set aside first.
  // Measured: what is free plus what this app's own extra develops already hold (they will give it back as they finish).
  const own = measured && typeof facts.ownExtraBytes === 'number' && Number.isFinite(facts.ownExtraBytes) && facts.ownExtraBytes > 0 ? facts.ownExtraBytes : 0;
  const free = planned === null ? null : Math.max(0, planned + own - (facts.budget.import > 0 ? LANE_COSTS.wasmHalf : 0));
  // The page's measured peak decides how many develops the memory really holds (PAGE_PEAK_*), at most half of it:
  // - a browser that only reports deviceMemory (a floor; Chromium says at most 8, so an 8 GB laptop and a 16 GB one look
  //   the same) must fit the whole page's peak in half of what it reports: 8 GB keeps one develop;
  // - measured free memory (the desktop app's resource sample) is what is left beside the page already running, so each
  //   develop beside the first must fit in MEASURED_MEMORY_SHARE (80 %) of it, the rest kept as headroom.
  const peakCap = measured
    ? 1 + Math.floor((MEASURED_MEMORY_SHARE * Math.max(0, free ?? 0)) / PAGE_PEAK_PER_EXTRA_DEVELOP)
    : device
      ? 1 + Math.floor(Math.max(0, PAGE_PEAK_SHARE * (facts.deviceMemoryGB as number) * GB - PAGE_PEAK_ONE_DEVELOP) / PAGE_PEAK_PER_EXTRA_DEVELOP)
      : 1;
  // Faster saves: the person has said the memory is there. A browser then allows up to FASTER_SAVES_MAX at once (each about
  // 3.5 GB more, as the setting says), still within the cores and the browser's own cap; a phone keeps one.
  if (facts.fasterSaves === true && !measured && platform === 'browser') {
    const memoryCap = Math.min(FASTER_SAVES_MAX, laneBudget({ platform, cores: facts.cores, freeMemoryBytes: Number.MAX_SAFE_INTEGER }).developSlots);
    const coreCap = Math.max(1, facts.budget.foreground);
    return { size: Math.max(1, Math.min(memoryCap, coreCap)), memoryCap, coreCap, memoryFrom: 'setting' };
  }
  const memoryCap = Math.max(1, Math.min(laneBudget({ platform, cores: facts.cores, freeMemoryBytes: free }).developSlots, peakCap));
  const coreCap = facts.route === 'native' ? memoryCap : Math.max(1, facts.budget.foreground);
  return { size: Math.max(1, Math.min(memoryCap, coreCap)), memoryCap, coreCap, memoryFrom: measured ? 'measured' : device ? 'device' : 'unknown' };
}
