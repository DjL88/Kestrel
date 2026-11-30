/**
 * The V3 engine's one-at-a-time lock for full-size pictures, served by priority (heavyLock.test.ts).
 *
 * One slot: a full-size develop, export or 100% stage runs alone. Waiters are served by class (lowest first), then by
 * arrival. A running job is never pre-empted. The slot is released when the job settles, whether it resolved or threw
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
 */

export const HEAVY = {
  detail: 0,
  focusedEdit: 1,
  exportFile: 2,
  backgroundEdit: 3,
  sensorMeasure: 4,
} as const;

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
  /** Whether the slot is taken. */
  busy(): boolean;
}

interface Waiter {
  cls: HeavyRank;
  seq: number;
  grant: () => void;
}

export function createHeavyLock(): HeavyLock {
  const waiters: Waiter[] = [];
  let taken = false;
  let arrivals = 0;

  const next = () => {
    if (taken || !waiters.length) return;
    const ranks = waiters.map((w) => (typeof w.cls === 'function' ? w.cls() : w.cls));
    let best = 0;
    for (let i = 1; i < waiters.length; i += 1) {
      if (ranks[i] < ranks[best] || (ranks[i] === ranks[best] && waiters[i].seq < waiters[best].seq)) best = i;
    }
    const [chosen] = waiters.splice(best, 1);
    taken = true;
    chosen.grant();
  };

  const hold = (cls: HeavyRank): Promise<() => void> => new Promise((granted) => {
    waiters.push({
      cls, seq: (arrivals += 1),
      grant: () => {
        let released = false;
        granted(() => {
          if (released) return;
          released = true;
          taken = false;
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

  return { run, hold, waiting: () => waiters.length, busy: () => taken };
}
