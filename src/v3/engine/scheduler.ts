/**
 * The V3 engine's lane rules, as pure code (scheduler.test.ts).
 *
 * Two edit-worker lanes:
 * - foreground: the photo on screen. Renders, proxies, 100% tiles and `editNow` analyses. A render is never queued
 *   behind an analyse or an export; the newest render for a photo replaces an older one still waiting.
 * - background: exports, then analyses for the pick queue. It transfers each analysed working copy to the foreground
 *   lane, so nothing is developed twice.
 *
 * New background work waits while a slider or handle is held, and for `DRAG_PAUSE_MS` after it is let go.
 */

import { WORK } from '../../core/workPriority';

export type Lane = 'foreground' | 'background';

/** Every kind of job a lane runs, in the order a lane serves them (lowest first). */
export type JobClass = 'adopt' | 'render' | 'tile' | 'detail-open' | 'proxy' | 'encode' | 'outline' | 'export' | 'analyse';

/**
 * The order a lane serves its jobs in, from the one order for all work (src/core/workPriority.ts WORK): the change being
 * made first, then the photo on screen's 100% view, ..., an export before the pick queue's analyses.
 */
export const PRIORITY: Readonly<Record<JobClass, number>> = {
  adopt: WORK.adopt.lane, render: WORK.render.lane, tile: WORK.tile.lane, 'detail-open': WORK['detail-open'].lane, proxy: WORK.proxy.lane,
  encode: WORK.encode.lane, outline: WORK.outline.lane, export: WORK.export.lane, analyse: WORK.analyse.lane,
};

/** How long new background work waits after the last drag ends. */
export const DRAG_PAUSE_MS = 1000;

export interface Queued<T> {
  job: T;
  cls: JobClass;
  /** The photo it is for, when it is for one. */
  photo: string | null;
  /** Order of arrival: within one priority, first come first served. */
  seq: number;
  /** When it was queued (ms, any clock the caller uses consistently). */
  at: number;
}

/** Which jobs of the same photo a newly queued job makes pointless: they are dropped, never run. */
function supersedes(incoming: JobClass, waiting: JobClass): boolean {
  if (incoming === 'render') return waiting === 'render' || waiting === 'encode';
  if (incoming === 'encode') return waiting === 'encode';
  if (incoming === 'tile') return waiting === 'tile';
  if (incoming === 'proxy') return waiting === 'proxy';
  return false;
}

/**
 * A lane's waiting jobs: served by priority, then arrival. `push` returns the jobs it superseded so the caller can tell
 * whoever was waiting on them (they resolve as superseded, never hang).
 */
export class LaneQueue<T> {
  private items: Queued<T>[] = [];
  private nextSeq = 0;

  get size(): number { return this.items.length; }

  push(job: T, cls: JobClass, photo: string | null, at: number): T[] {
    const dropped: T[] = [];
    if (photo !== null) {
      this.items = this.items.filter((item) => {
        const drop = item.photo === photo && supersedes(cls, item.cls);
        if (drop) dropped.push(item.job);
        return !drop;
      });
    }
    this.items.push({ job, cls, photo, seq: (this.nextSeq += 1), at });
    return dropped;
  }

  /** The next job to run, removed from the queue, or null. */
  next(): Queued<T> | null {
    if (!this.items.length) return null;
    let best = 0;
    for (let i = 1; i < this.items.length; i += 1) {
      const a = this.items[i], b = this.items[best];
      if (PRIORITY[a.cls] < PRIORITY[b.cls] || (PRIORITY[a.cls] === PRIORITY[b.cls] && a.seq < b.seq)) best = i;
    }
    return this.items.splice(best, 1)[0];
  }

  /** Drop every waiting job for a photo (or all when photo is undefined); returns them. */
  drop(photo?: string): T[] {
    const out: T[] = [];
    this.items = this.items.filter((item) => {
      const hit = photo === undefined || item.photo === photo;
      if (hit) out.push(item.job);
      return !hit;
    });
    return out;
  }

  /** The classes waiting, in serving order (for tests and the speed marks). */
  order(): JobClass[] {
    return [...this.items].sort((a, b) => PRIORITY[a.cls] - PRIORITY[b.cls] || a.seq - b.seq).map((item) => item.cls);
  }
}

/** The lane a job belongs on. An analyse goes to the foreground only for the photo on screen (editNow). */
export function laneFor(cls: JobClass, forPhotoOnScreen: boolean): Lane {
  if (cls === 'analyse') return forPhotoOnScreen ? 'foreground' : 'background';
  if (cls === 'export') return 'background';
  return 'foreground';
}

/** Foreground jobs that are short and for the photo on screen: an export may queue behind them, never the reverse. */
const SHORT_FOREGROUND: ReadonlySet<JobClass> = new Set<JobClass>(['adopt', 'render', 'tile', 'proxy', 'encode', 'outline']);

/**
 * The lane for one export file, given the jobs each lane is still running or holding. A worker runs its jobs one at a
 * time, in the order they were posted, so a file put on the background lane waits for every pick-queue analyse already
 * posted there, after its own full-size slot was granted (a phone save took 12.9 s during "Editing your best",
 * release-candidate walkthrough, 1 Dec 2026). So an export never queues behind background analyses:
 * - background lane empty or only exporting: the background lane, as before;
 * - background lane holding analyses: the foreground lane, unless the foreground is itself running long work (a 100%
 *   detail stage, an editNow analyse or another export). Renders and tiles for the photo on screen already waiting run
 *   first (they were posted first), so the photo on screen is still drawn before the file is made.
 * Both lanes run the same worker, so the file is the same, byte for byte. Memory is unchanged: the heavy lock still
 * grants the full-size slot (heavyLock.ts, export files before background edits).
 */
export function exportLaneFor(foreground: readonly JobClass[], background: readonly JobClass[]): Lane {
  if (!background.some((cls) => cls === 'analyse')) return 'background';
  return foreground.every((cls) => SHORT_FOREGROUND.has(cls)) ? 'foreground' : 'background';
}

/** Interaction state for the drag pause. */
export interface DragState { active: boolean; endedAt: number }

export const idleDrag = (): DragState => ({ active: false, endedAt: -Infinity });

/** Whether new background work may start now; when not, how long to wait before asking again. */
export function backgroundMayStart(drag: DragState, now: number): { ok: true } | { ok: false; waitMs: number } {
  if (drag.active) return { ok: false, waitMs: DRAG_PAUSE_MS };
  const left = drag.endedAt + DRAG_PAUSE_MS - now;
  return left > 0 ? { ok: false, waitMs: left } : { ok: true };
}

/** The longest the photo on screen holds back the next batch photo (a render that never lands must not stop the batch). */
export const FOCUS_YIELD_MAX_MS = 4000;

/**
 * Whether the batch auto edit should wait before starting its next photo, so it never competes with the photo on
 * screen: wait while that photo is being prepared, or while a change to it has not yet been drawn exactly. Bounded by
 * FOCUS_YIELD_MAX_MS from when the batch first asked.
 */
export function yieldToFocus(
  focus: { status: string; renderState?: string; afterUrl?: string | null } | null, waitedMs: number,
): boolean {
  if (!focus || !(waitedMs < FOCUS_YIELD_MAX_MS)) return false;
  if (focus.status === 'developing' || focus.status === 'editing') return true;
  const shown = focus.status === 'ready' || focus.status === 'left-as-shot';
  return shown && !!focus.afterUrl && (focus.renderState === 'preview' || focus.renderState === 'refining');
}

/** The drag state after a slider is pressed or let go. */
export function dragAt(drag: DragState, active: boolean, now: number): DragState {
  if (active) return { active: true, endedAt: drag.endedAt };
  return drag.active ? { active: false, endedAt: now } : drag;
}

/**
 * Neighbour prefetch: the photos to prepare after the one on screen, nearest first, at most `limit`,
 * skipping the one on screen and repeats.
 */
export function prefetchOrder(focus: string | null, neighbours: readonly string[], limit = 2): string[] {
  const out: string[] = [];
  for (const id of neighbours) {
    if (id === focus || out.includes(id)) continue;
    out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

/** Detail preparation takes priority; ready detail only holds back batch work on a one-slot device.
 * The caller passes one slot if available memory has not been measured. The heavy lock still enforces capacity.
 */
export function yieldToDetail(active: boolean, state: 'waiting' | 'making' | 'ready' | 'failed' | undefined, slots: number): boolean {
  if (!active || state === 'failed') return false;
  return state !== 'ready' || slots < 2;
}
