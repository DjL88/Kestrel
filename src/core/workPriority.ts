/**
 * The one order for all of V3's work (owner, 2 Dec 2026): a one-off task in front of the person goes first. Highest first:
 *
 *   1 preview  the photo on screen reaching its exact, full-quality picture (the exact render, 100% tiles, full detail)
 *   2 edit     a change the person is making (a slider, a handle)
 *   3 export   a save the person asked for
 *   4 auto     "Editing your best": the pick queue's Auto edits in the background
 *   5 import   reading, measuring, the models and pre-warm
 *
 * Between 1 and 2: a slider being held stays instant (its live draft and render go first), and the photo on screen's
 * exact picture beats everything in the background and catches up the moment the slider is let go.
 *
 * Every piece of work is a row of `WORK` with its tier. The edit lanes' queue order (src/v3/engine/scheduler.ts
 * PRIORITY), the full-size lock's classes (heavyLock.ts HEAVY) and the core budget (v3LaneBudget.ts) all read this one
 * table; workPriority.test.ts checks each rule. Pure, no platform code.
 */

export const TIER = { preview: 1, edit: 2, export: 3, auto: 4, import: 5 } as const;
export type Tier = (typeof TIER)[keyof typeof TIER];

/**
 * Every piece of work, its tier and, for the edit lanes' jobs, the order a lane serves them in (`lane`, lowest first).
 * - adopt: a working copy handed over by the background lane; instant, and the photo on screen may be waiting for it.
 * - render: the change being made (or the exact picture after it): first in a lane, so a held slider stays instant.
 * - tile, detail-open: the photo on screen's 100% view. proxy: the GPU draft's base. encode: the JPEG behind a render.
 * - outline: a mask outline tied to a kept working copy. export: one file of a save. analyse: an Auto edit.
 * - The full-size lock's classes (heavy*) and the import's work (measure, pipeline) have no lane order.
 */
export const WORK = {
  adopt: { tier: TIER.preview, lane: 0 },
  render: { tier: TIER.edit, lane: 1 },
  tile: { tier: TIER.preview, lane: 2 },
  'detail-open': { tier: TIER.preview, lane: 3 },
  proxy: { tier: TIER.edit, lane: 4 },
  encode: { tier: TIER.edit, lane: 5 },
  outline: { tier: TIER.edit, lane: 6 },
  export: { tier: TIER.export, lane: 7 },
  analyse: { tier: TIER.auto, lane: 8 },
  heavyDetail: { tier: TIER.preview, heavy: 0 },
  heavyFocusedEdit: { tier: TIER.preview, heavy: 1 },
  heavyExportFile: { tier: TIER.export, heavy: 2 },
  heavyBackgroundEdit: { tier: TIER.auto, heavy: 3 },
  heavySensorMeasure: { tier: TIER.import, heavy: 4 },
  measure: { tier: TIER.import },
  pipeline: { tier: TIER.import },
  prewarm: { tier: TIER.import },
} as const;

export type Work = keyof typeof WORK;

/**
 * The one exception to "a higher tier is never served after a lower one" in a lane: the change being made (render, tier
 * 2) goes before the photo on screen's 100% view and adopted copies' follow-ups (tier 1), so a held slider stays instant.
 */
export const LANE_EXCEPTIONS: readonly (readonly [Work, Work])[] = [['render', 'tile'], ['render', 'detail-open']];

/**
 * The full-size lock keeps this many slots for tiers 1 and 2 (the photo on screen's develop and the 100% stage) beyond the
 * develop pool's own: a running background develop (tier 4), an export file (tier 3) or an import's sensor measure (tier
 * 5) can then never make the photo on screen wait. Only where it is safe: the desktop app's native develop, with at
 * least FOREGROUND_RESERVE_MIN_FREE_BYTES measured free (a native develop holds about 1 GB at its peak). Elsewhere the
 * photo on screen waits for at most the one running develop, which lets its slot go once its working copy is made.
 */
export const FOREGROUND_RESERVE_MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024;
export function foregroundReserve(facts: { route: 'native' | 'wasm'; mobile?: boolean; freeMemoryBytes?: number | null }): number {
  const free = facts.freeMemoryBytes;
  return facts.route === 'native' && !facts.mobile && typeof free === 'number' && Number.isFinite(free) && free >= FOREGROUND_RESERVE_MIN_FREE_BYTES ? 1 : 0;
}

/** Whether work of this tier may take the full-size lock's reserved slot: only the photo on screen and the change being made. */
export const mayUseReserve = (tier: Tier): boolean => tier <= TIER.edit;

/**
 * The import's share of the usable cores while work of tiers 1-4 runs beside it (the rest goes to that work): import is
 * last in the order, so it keeps a quarter, at least one thread so it never stalls.
 */
export const IMPORT_SHARE_BESIDE_WORK = 0.25;

/**
 * The import's pipeline tasks at once while the photo on screen is being developed or analysed (tier 1 running): the
 * pipeline's models compete for the same cores and memory, so at most this many keep going.
 */
export const PIPELINE_BESIDE_PREVIEW = 1;

/** No new import work (a measure, a pipeline task) starts while a slider or handle is held (tier 2 in front of the person). */
export const importMayStartWhileHeld = false;
