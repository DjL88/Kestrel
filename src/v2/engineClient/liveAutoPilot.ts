import type { BatchDefinition, ScheduledContext, SchedulerTicket } from '../../core/engineScheduler';
import { liveAutoPriority, nextLiveAuto } from '../../core/liveAutoQueue';
import type { CullingState, PhotoFrame } from '../../core/types';
import { v2Text } from '../../i18n/areas/v2';
import type { AutoEditOutcome } from './autoEditPhoto';

/** What the live queue needs from the workspace. Every function reads the workspace as it is when it is called. */
export interface LiveAutoEnv {
  submit<Item, Snapshot>(definition: BatchDefinition<Item, Snapshot>): Promise<SchedulerTicket>;
  /** Keep the queue's one Tasks row open between photos (engineScheduler holdGroup); `onCancel` when it is cancelled there. */
  holdGroup(key: string, onCancel: () => void): () => void;
  state(): CullingState | null;
  hidden(frame: PhotoFrame): boolean;
  /** The photo on the canvas, and with `withSelection` (while the import runs) the selected photos: never edited by the queue. */
  onScreen(state: CullingState, frameId: string, withSelection: boolean): boolean;
  /**
   * Quick add: this photo's whole original is still being checked. While the import runs such a photo waits, so the
   * queue never asks for an extra whole-file read (or holds the processor for one) in the middle of the import; once the
   * import has ended it is checked first and then edited (autoEditPhoto's `prove`).
   */
  pendingOriginal?(frame: PhotoFrame): boolean;
  /** Auto-pilot is still the project's mode. */
  allowed(): boolean;
  /** Check one photo and write its edit (src/v2/engineClient/autoEditPhoto.ts, with the on-screen check at write time). */
  editPhoto(projectKey: string, frameId: string, ctx: ScheduledContext, withSelection: boolean): Promise<AutoEditOutcome>;
  notice(text: string): void;
  now(): number;
}

interface Run {
  projectKey: string;
  controller: AbortController;
  /** Stable keys of photos still to check; matched on the live project, so a photo brought back also matches. */
  pending: Set<string>;
  /** Every key ever fed, so the end of the import does not feed a photo that was already checked. */
  fed: Set<string>;
  importing: boolean;
  importBusyMs: number;
  autoBusyMs: number;
  inFlight: object | null;
  /** Tries left to wait for photos the import committed that the project does not show yet. */
  waits: number;
  ticket: SchedulerTicket | null;
  /** Ends the hold on the queue's Tasks row (set once the first photo is submitted). */
  release: (() => void) | null;
  count: { edited: number; left: number; held: number; elsewhere: number };
}

export interface LiveAutoPilot {
  /** A new import into this project begins: a queue the person cancelled in Tasks for an earlier import may run again. */
  importStarted(projectKey: string): void;
  /** The person chose Auto-pilot again: a queue they cancelled in Tasks may run again. */
  allowAgain(): void;
  /** Photos of a running import that have just been added to the project (never photos it already had). */
  feed(projectKey: string, keys: readonly string[]): void;
  /** The import ended (done, failed or stopped): no more bump, and these photos, if any, join the queue. */
  importEnded(projectKey: string, keys?: readonly string[]): void;
  /** Measure the time each import group holds the processor, for the share. */
  timeImport<A extends unknown[], R>(projectKey: string, work: (...args: A) => Promise<R>): (...args: A) => Promise<R>;
  /** Look for the next photo (after the project changed, for example). */
  kick(): void;
  /** Stop at once. Returns how many it had edited, or null when no queue was running. */
  stop(): number | null;
}

/**
 * Auto-pilot while importing (preview `flightBatchLive`): one live queue per open project that edits the photos of an
 * import as they arrive, best first, one photo at a time, under one Tasks row. While the import runs a photo only takes
 * a slot between two import groups when Auto-pilot's measured share of the busy time allows it; once the import ends
 * the rest follow at the background batch's low priority, and one notice says what was done when the queue is empty.
 * Switching to Solo or Co-pilot, leaving the project, or cancelling the row in Tasks stops it. A queue cancelled in
 * Tasks stays stopped for the rest of that import: later groups and the end of the import do not start it again.
 */
export function createLiveAutoPilot(env: LiveAutoEnv): LiveAutoPilot {
  let run: Run | null = null;
  /** The project whose queue the person cancelled in Tasks, until the next import or until they choose Auto-pilot again. */
  let stoppedFor: string | null = null;
  const words = v2Text.flight;

  const start = (projectKey: string): Run => {
    if (run && run.projectKey !== projectKey) halt();
    if (!run) {
      run = {
        projectKey, controller: new AbortController(), pending: new Set(), fed: new Set(), importing: false,
        importBusyMs: 0, autoBusyMs: 0, inFlight: null, waits: 0, ticket: null, release: null,
        count: { edited: 0, left: 0, held: 0, elsewhere: 0 },
      };
    }
    return run;
  };
  const add = (current: Run, keys: readonly string[]) => {
    for (const key of keys) if (!current.fed.has(key)) { current.fed.add(key); current.pending.add(key); }
  };
  const halt = (): Run | null => {
    const current = run;
    run = null;
    if (!current) return null;
    current.controller.abort();
    current.ticket?.cancel();
    current.release?.();
    return current;
  };
  /** Cancelled on its Tasks row: it stops, says what it had done, and stays stopped for this import. */
  const cancelled = (current: Run) => {
    if (run !== current || current.controller.signal.aborted) return;
    halt();
    stoppedFor = current.projectKey;
    env.notice(words.batchStopped(current.count.edited));
  };
  const finish = (current: Run) => {
    if (run !== current) return;
    run = null;
    current.release?.();
    const { edited, left, held, elsewhere } = current.count;
    if (edited + left + held + elsewhere > 0) env.notice(words.batchDone(edited, left, elsewhere, held));
  };
  const settle = (current: Run, token: object, frame: PhotoFrame, outcome: AutoEditOutcome | 'failed') => {
    if (current.inFlight !== token) return;
    current.inFlight = null;
    current.ticket = null;
    if (current.controller.signal.aborted) return;
    // Opened while it was checked: the queue tries again once it is off screen (it is counted if the queue ends first).
    if (outcome === 'deferred') current.pending.add(frame.stableKey);
    else if (outcome !== 'failed') current.count[outcome] += 1;
    kick();
  };

  const kick = () => {
    const current = run;
    if (!current || current.controller.signal.aborted || current.inFlight || !env.allowed()) return;
    const state = env.state();
    if (!state || state.shoot.id !== current.projectKey) return;
    // While importing the selection is the person's too (they may be culling it); afterwards only the canvas photo is.
    const withSelection = current.importing;
    const pick = nextLiveAuto(state.frames, current.pending, {
      onScreen: (frame) => env.onScreen(state, frame.id, withSelection), hidden: env.hidden,
      waiting: (frame) => current.importing && env.pendingOriginal?.(frame) === true,
    });
    for (const key of pick.editedElsewhere) { current.pending.delete(key); current.count.elsewhere += 1; }
    const frame = pick.next;
    if (!frame) {
      if (current.importing) return;
      // The last group's photos reach the project a moment after the import ends: wait for them (about 2 s at most).
      if (pick.missing > 0 && current.waits < 20) { current.waits += 1; setTimeout(kick, 100); return; }
      // Only the photo on the canvas is left: Auto-pilot's open-photo check has it, so the queue says it left it.
      current.count.left += pick.onScreen.length;
      finish(current);
      return;
    }
    const priority = liveAutoPriority(current);
    if (priority === null) return; // The import has the processor until Auto-pilot's share is back under its limit.
    const token = {};
    current.inFlight = token;
    current.pending.delete(frame.stableKey);
    const { projectKey } = current;
    const groupKey = `autopilot:${projectKey}`;
    // One row in Tasks for the whole queue, counting up, held open between photos (also while it waits for the import).
    current.release ??= env.holdGroup(groupKey, () => cancelled(current));
    void env.submit({
      title: words.batchTitle, kind: 'auto-edit', resource: 'cpu', priority, pauseable: false,
      group: { key: groupKey, title: words.batchTitle },
      items: [{ id: frame.id, name: frame.filename }],
      snapshot: { projectId: projectKey },
      itemId: (item) => item.id, itemLabel: (item) => item.name,
      runItem: async (item, _, ctx) => {
        const began = env.now();
        let outcome: AutoEditOutcome | 'failed' = 'failed';
        try {
          outcome = await env.editPhoto(projectKey, item.id, ctx, withSelection);
        } finally {
          current.autoBusyMs += Math.max(0, env.now() - began);
          if (!ctx.signal.aborted) settle(current, token, frame, outcome);
        }
      },
    }).then((ticket) => {
      if (current.inFlight === token) current.ticket = ticket;
      if (current.controller.signal.aborted) ticket.cancel();
      return ticket.finished;
    }).then((result) => {
      // Cancelled in Tasks (not by a mode change or leaving the project): the queue stops, and says what it had done.
      if (result === 'cancelled' && run === current && !current.controller.signal.aborted) { cancelled(current); return; }
      // A photo stopped by the watchdog never reaches its own `finally` in time: free the queue here.
      settle(current, token, frame, 'failed');
    }).catch(() => settle(current, token, frame, 'failed'));
  };

  return {
    importStarted(projectKey) {
      if (stoppedFor === projectKey) stoppedFor = null;
    },
    allowAgain() {
      stoppedFor = null;
    },
    feed(projectKey, keys) {
      if (!keys.length || stoppedFor === projectKey) return;
      const current = start(projectKey);
      current.importing = true;
      add(current, keys);
      kick();
    },
    importEnded(projectKey, keys) {
      if (stoppedFor === projectKey) return;
      // Only for the open project: one the person has left is not edited behind their back (as the batch after an import).
      if (keys?.length && env.state()?.shoot.id === projectKey) add(start(projectKey), keys);
      if (run?.projectKey !== projectKey) return;
      if (run.importing) run.waits = 0;
      run.importing = false;
      kick();
    },
    timeImport(projectKey, work) {
      return async (...args) => {
        const began = env.now();
        try {
          return await work(...args);
        } finally {
          if (run?.projectKey === projectKey && run.importing) {
            run.importBusyMs += Math.max(0, env.now() - began);
            kick();
          }
        }
      };
    },
    kick,
    stop() {
      const current = halt();
      // A queue that had started counts, even one caught up and waiting for the next group of the import.
      return current && (current.importing || current.inFlight || current.pending.size || current.count.edited) ? current.count.edited : null;
    },
  };
}
