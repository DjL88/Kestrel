/**
 * The V3 engine's one-at-a-time lock for full-size pictures, served by priority (heavyLock.test.ts).
 *
 * One slot by default: a full-size develop, export or 100% stage runs alone. With more slots (`resize`, sized by the V3
 * develop pool from the one budget, src/core/v3LaneBudget.ts `developPoolSize`), that many run side by side, each on its
 * own decoder worker. Waiters are served by class (lowest first), then by arrival, whenever a slot comes free, so the
 * photo on screen and the 100% stage never wait longer than the first running job to finish, however many slots there
 * are (with one slot, that was the one running job). A running job is never pre-empted. The slot is released when the job settles, whether it resolved or threw
 * (a job's own time limit ends it with a throw). A hold keeps the slot until its release is called: the 100% detail
 * stage lives that long. A waiter may give its class as a getter, read each time the slot is handed on: the edit pump asks
 * for whichever photo is at the head of its queue when the slot comes free, so a photo put on screen while it waits is
 * not passed by export files that asked after it.
 *
 * The classes:
 * - 0 the 100% detail stage;
 * - 1 an edit for the photo on screen, or one asked for now (editNow);
 * - 2 one file of an export the person asked for;
 * - 3 an edit for the pick queue, in the background;
 * - 4 the measure of a RAW with no embedded preview, from its sensor data.
 *
 * The classes and their tiers come from the one order for all work (src/core/workPriority.ts). With a reserve
 * (`reserve`, workPriority.ts `foregroundReserve`), the photo on screen and the 100% stage (tiers 1 and 2) may take that many
 * slots beyond the pool's own, which nothing else ever takes: they then never wait for a running background develop, an
 * export file or a sensor measure. Everything else still shares the pool's own slots.
 */
import { mayUseReserve, WORK, type Tier } from '../../core/workPriority';


export const HEAVY = {
  detail: WORK.heavyDetail.heavy,
  focusedEdit: WORK.heavyFocusedEdit.heavy,
  exportFile: WORK.heavyExportFile.heavy,
  backgroundEdit: WORK.heavyBackgroundEdit.heavy,
  sensorMeasure: WORK.heavySensorMeasure.heavy,
} as const;

/** Each class's tier in the one order (src/core/workPriority.ts): which may take the reserved slot (`mayUseReserve`). */
const TIER_OF: Readonly<Record<number, Tier>> = {
  [HEAVY.detail]: WORK.heavyDetail.tier, [HEAVY.focusedEdit]: WORK.heavyFocusedEdit.tier, [HEAVY.exportFile]: WORK.heavyExportFile.tier,
  [HEAVY.backgroundEdit]: WORK.heavyBackgroundEdit.tier, [HEAVY.sensorMeasure]: WORK.heavySensorMeasure.tier,
};

export type HeavyClass = (typeof HEAVY)[keyof typeof HEAVY];

/** A class, or a getter read when the slot is handed on. */
export type HeavyRank = HeavyClass | (() => HeavyClass);

export interface HeavyLock {
  /** Runs the work alone once the slot is granted; the slot is released when it settles. */
  run<T>(cls: HeavyRank, work: () => Promise<T>): Promise<T>;
  /** Takes the slot and keeps it until the returned release is called (once; later calls do nothing). */
  hold(cls: HeavyRank): Promise<() => void>;
  /** How many are waiting for the slot. */
  waiting(): number;
  /** Whether any slot is taken. */
  busy(): boolean;
  /** Slots taken now. */
  taken(): number;
  /** Slots from now on (at least 1). A running job is never stopped; a smaller size takes effect as jobs finish. */
  resize(slots: number): void;
  /** Slots now. */
  slots(): number;
  /** Slots kept beyond `slots` for the photo on screen and the 100% stage only (tiers 1 and 2); 0 for none. */
  reserve(slots: number): void;
  /** A waiter's class getter may now say something else (the photo on screen moved to the head of the edit queue): look again. */
  nudge(): void;
}

interface Waiter {
  cls: HeavyRank;
  seq: number;
  grant: () => void;
}

const slotCount = (slots: number) => (Number.isFinite(slots) && slots >= 1 ? Math.floor(slots) : 1);

export function createHeavyLock(initialSlots = 1): HeavyLock {
  const waiters: Waiter[] = [];
  let taken = 0;
  let size = slotCount(initialSlots);
  let arrivals = 0;
  let reserved = 0;

  // A free slot of the pool's own goes to the best waiter of any class; a reserved one only to tiers 1 and 2. `taken`
  // counts every slot, so the other classes never hold more than the pool's own.
  const next = () => {
    while (waiters.length) {
      if (taken < size) { grantBest(() => true); continue; }
      if (taken < size + reserved && grantBest((rank) => mayUseReserve(TIER_OF[rank] ?? WORK.heavySensorMeasure.tier))) continue;
      break;
    }
  };

  /** Grant the best waiter whose class `may` take the slot; false when none may. */
  const grantBest = (may: (rank: number) => boolean): boolean => {
    const ranks = waiters.map((w) => (typeof w.cls === 'function' ? w.cls() : w.cls));
    let best = -1;
    for (let i = 0; i < waiters.length; i += 1) {
      if (!may(ranks[i])) continue;
      if (best < 0 || ranks[i] < ranks[best] || (ranks[i] === ranks[best] && waiters[i].seq < waiters[best].seq)) best = i;
    }
    if (best < 0) return false;
    const [chosen] = waiters.splice(best, 1);
    taken += 1;
    chosen.grant();
    return true;
  };

  const hold = (cls: HeavyRank): Promise<() => void> => new Promise((granted) => {
    waiters.push({
      cls, seq: (arrivals += 1),
      grant: () => {
        let released = false;
        granted(() => {
          if (released) return;
          released = true;
          taken -= 1;
          next();
        });
      },
    });
    next();
  });

  const run = async <T>(cls: HeavyRank, work: () => Promise<T>): Promise<T> => {
    const release = await hold(cls);
    try {
      return await work();
    } finally {
      release();
    }
  };

  return {
    run, hold, waiting: () => waiters.length, busy: () => taken > 0, taken: () => taken,
    resize: (slots: number) => { size = slotCount(slots); next(); },
    slots: () => size,
    reserve: (slots: number) => { reserved = Number.isFinite(slots) && slots > 0 ? Math.floor(slots) : 0; next(); },
    nudge: () => next(),
  };
}
