/**
 * "If a job is stuck on 1 image, skip and come back later" (owner, 2 Dec 2026). Pure rules for any job that works through
 * photos one after another (Editing your best, reading and measuring an import, an export, model work):
 *
 * - **Stuck means no progress, not slow.** A photo is stuck only when nothing about it has moved for `noProgressMs`; a
 *   large export that is still moving is left alone (every progress report resets the clock).
 * - **Skip, carry on.** A stuck photo is set aside at once: it goes to the back of the queue and the job takes the next one.
 * - **Come back later.** It is tried again once the rest are done, and not before `retryAfterMs` has passed since it was
 *   set aside (a slow drive has time to wake). At most `maxTries` attempts in all, then it is given up with its reason.
 * - **Nothing hidden.** Each set-aside photo is listed (`skipped`), and each given-up one keeps the reason, so Jobs can say
 *   "Skipped for now: … will try again" and the receipt can name it with "Try again". A skipped photo is never marked
 *   done, and nothing here rejects a photo or touches an original.
 *
 * The caller keeps an answer that arrives late for a photo already set aside from holding its lane (it drops the answer,
 * as the quarantine rules in developService.ts and nativeImportIo.ts do); `isCurrentAttempt` tells it which answers count.
 */

export interface StuckPolicy {
  /** How long with no progress at all before a photo counts as stuck. */
  noProgressMs: number;
  /** Attempts in all (the first one included) before a photo is given up. */
  maxTries: number;
  /** How long a set-aside photo waits before it is tried again (and only once nothing else is waiting). */
  retryAfterMs: number;
}

export const DEFAULT_STUCK_POLICY: StuckPolicy = { noProgressMs: 60_000, maxTries: 3, retryAfterMs: 15_000 };

export interface StuckEntry {
  id: string;
  /** Attempts started so far. */
  tries: number;
  /** When it was last set aside (for the retry wait); null when it never was. */
  setAsideAt: number | null;
  /** Why it was set aside last ('no-progress', 'by-hand', or the step's own reason). */
  reason: string | null;
}

export interface StuckState {
  /** Waiting to start, in order. */
  queue: string[];
  /** The one being worked on, its attempt number, and when it last moved. */
  current: { id: string; attempt: number; lastProgressAt: number } | null;
  entries: Map<string, StuckEntry>;
  /** Given up after `maxTries`, with the reason, in the order it happened. */
  givenUp: { id: string; reason: string }[];
}

export function stuckState(ids: readonly string[]): StuckState {
  return { queue: [...ids], current: null, entries: new Map(ids.map((id) => [id, { id, tries: 0, setAsideAt: null, reason: null }])), givenUp: [] };
}

const entryOf = (state: StuckState, id: string): StuckEntry => {
  let entry = state.entries.get(id);
  if (!entry) { entry = { id, tries: 0, setAsideAt: null, reason: null }; state.entries.set(id, entry); }
  return entry;
};

/** Photos set aside and waiting to be tried again (for "Skipped for now: …"). */
export function skippedNow(state: StuckState): StuckEntry[] {
  return state.queue.map((id) => state.entries.get(id)).filter((e): e is StuckEntry => !!e && e.setAsideAt !== null);
}

/**
 * The next photo to start, or null when nothing can start now. Photos never set aside come first, in order; a set-aside
 * one only once none of those is left, and only after its wait. `wakeAt` says when to look again when one is waiting.
 */
export function nextToStart(state: StuckState, now: number, policy: StuckPolicy = DEFAULT_STUCK_POLICY): { id: string | null; wakeAt: number | null } {
  if (state.current) return { id: null, wakeAt: null };
  const fresh = state.queue.find((id) => entryOf(state, id).setAsideAt === null);
  if (fresh) return { id: fresh, wakeAt: null };
  let wakeAt: number | null = null;
  for (const id of state.queue) {
    const due = (entryOf(state, id).setAsideAt ?? 0) + policy.retryAfterMs;
    if (due <= now) return { id, wakeAt: null };
    wakeAt = wakeAt === null ? due : Math.min(wakeAt, due);
  }
  return { id: null, wakeAt };
}

/** Start a photo from the queue: it becomes the current one, with a new attempt number. */
export function start(state: StuckState, id: string, now: number): number {
  const at = state.queue.indexOf(id);
  if (at >= 0) state.queue.splice(at, 1);
  const entry = entryOf(state, id);
  entry.tries += 1;
  state.current = { id, attempt: entry.tries, lastProgressAt: now };
  return entry.tries;
}

/** Any sign of life from the current photo (bytes read, a step done, export progress) resets its clock. */
export function progress(state: StuckState, id: string, attempt: number, now: number): void {
  if (state.current && state.current.id === id && state.current.attempt === attempt) state.current.lastProgressAt = now;
}

/** Is this answer for the attempt still in hand? A late answer for a photo already set aside is dropped by the caller. */
export function isCurrentAttempt(state: StuckState, id: string, attempt: number): boolean {
  return !!state.current && state.current.id === id && state.current.attempt === attempt;
}

/** The current photo finished (well or with its own error): it leaves the job's waiting list for good. */
export function finish(state: StuckState, id: string, attempt: number): boolean {
  if (!isCurrentAttempt(state, id, attempt)) return false;
  state.current = null;
  const entry = entryOf(state, id);
  entry.setAsideAt = null;
  return true;
}

/** Has the current photo made no progress for too long? */
export function isStuck(state: StuckState, now: number, policy: StuckPolicy = DEFAULT_STUCK_POLICY): boolean {
  return !!state.current && now - state.current.lastProgressAt >= policy.noProgressMs;
}

/**
 * Set the current photo aside (stuck, or "Skip this photo" by hand): to the back of the queue to be tried again, or given
 * up when it has had all its tries. Returns what happened, so Jobs can say it.
 */
export function setAside(state: StuckState, now: number, reason: string, policy: StuckPolicy = DEFAULT_STUCK_POLICY): { id: string; outcome: 'later' | 'given-up' } | null {
  const current = state.current;
  if (!current) return null;
  state.current = null;
  const entry = entryOf(state, current.id);
  entry.reason = reason;
  if (entry.tries >= policy.maxTries) {
    entry.setAsideAt = null;
    state.givenUp.push({ id: current.id, reason });
    return { id: current.id, outcome: 'given-up' };
  }
  entry.setAsideAt = now;
  state.queue.push(current.id);
  return { id: current.id, outcome: 'later' };
}

/** "Try again" from the receipt: a given-up photo goes back in the queue with a fresh set of tries. */
export function tryAgain(state: StuckState, id: string): boolean {
  const at = state.givenUp.findIndex((g) => g.id === id);
  if (at < 0) return false;
  state.givenUp.splice(at, 1);
  state.entries.set(id, { id, tries: 0, setAsideAt: null, reason: null });
  state.queue.push(id);
  return true;
}
