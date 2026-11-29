import type { BatchDefinition, ScheduledContext, SchedulerTicket } from '../../core/engineScheduler';
import { liveAutoPriority, nextLiveAuto } from '../../core/liveAutoQueue';
import type { CullingState, PhotoFrame } from '../../core/types';
import { v2Text } from '../../i18n/areas/v2';
import type { AutoEditOutcome } from './autoEditPhoto';

/** What the live queue needs from the workspace. Every function reads the workspace as it is when it is called. */
export interface LiveAutoEnv {
  submit<Item, Snapshot>(definition: BatchDefinition<Item, Snapshot>): Promise<SchedulerTicket>;
  state(): CullingState | null;
  hidden(frame: PhotoFrame): boolean;
  /** The photo on the canvas or in the selection: never edited by the live queue. */
  onScreen(state: CullingState, frameId: string): boolean;
  /** Auto-pilot is still the project's mode. */
  allowed(): boolean;
  /** Check one photo and write its edit (src/v2/engineClient/autoEditPhoto.ts, with the on-screen check at write time). */
  editPhoto(projectKey: string, frameId: string, ctx: ScheduledContext): Promise<AutoEditOutcome>;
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
  count: { edited: number; left: number; held: number; elsewhere: number };
}

export interface LiveAutoPilot {
  /** Photos of a running import that have just been added to the project. */
  feed(projectKey: string, keys: readonly string[]): void;
  /** The import ended (done, failed or stopped): no more bump, and these photos, if any, join the queue. */
  importEnded(projectKey: string, keys?: readonly string[]): void;
  /** Measure the time each import group holds the processor, for the share. */
  timeImport<A extends unknown[], R>(projectKey: string, work: (...args: A) => Promise<R>): (...args: A) => Promise<R>;
  /** Look for the next photo (after the project changed, for example). */
  kick(): void;
  /** Stop at once. Returns how many it had edited, or null when nothing was running. */
  stop(): number | null;
}

/**
 * Auto-pilot while importing (preview `flightBatchLive`): one live queue per open project that edits the photos of an
 * import as they arrive, best first, one photo at a time, under one Tasks row. While the import runs a photo only takes
 * a slot between two import groups when Auto-pilot's measured share of the busy time allows it; once the import ends
 * the rest follow at the background batch's low priority, and one notice says what was done when the queue is empty.
 * Switching to Solo or Co-pilot, leaving the project, or cancelling the row in Tasks stops it.
 */
export function createLiveAutoPilot(env: LiveAutoEnv): LiveAutoPilot {
  let run: Run | null = null;
  const words = v2Text.flight;

  const start = (projectKey: string): Run => {
    if (run && run.projectKey !== projectKey) halt();
    if (!run) {
      run = {
        projectKey, controller: new AbortController(), pending: new Set(), fed: new Set(), importing: false,
        importBusyMs: 0, autoBusyMs: 0, inFlight: null, waits: 0, ticket: null, count: { edited: 0, left: 0, held: 0, elsewhere: 0 },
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
    return current;
  };
  const finish = (current: Run) => {
    if (run !== current) return;
    run = null;
    const { edited, left, held, elsewhere } = current.count;
    if (edited + left + held + elsewhere > 0) env.notice(words.batchDone(edited, left, elsewhere, held));
  };
  const settle = (current: Run, token: object, frame: PhotoFrame, outcome: AutoEditOutcome | 'failed') => {
    if (current.inFlight !== token) return;
    current.inFlight = null;
    current.ticket = null;
    if (current.controller.signal.aborted) return;
    const state = env.state();
    // Opened while it was checked: it is the open-photo check's now, and the queue tries again once it is off screen.
    if (outcome === 'left' && state?.shoot.id === current.projectKey && env.onScreen(state, frame.id)) current.pending.add(frame.stableKey);
    else if (outcome !== 'failed') current.count[outcome] += 1;
    kick();
  };

  const kick = () => {
    const current = run;
    if (!current || current.controller.signal.aborted || current.inFlight || !env.allowed()) return;
    const state = env.state();
    if (!state || state.shoot.id !== current.projectKey) return;
    const pick = nextLiveAuto(state.frames, current.pending, { onScreen: (frame) => env.onScreen(state, frame.id), hidden: env.hidden });
    for (const key of pick.editedElsewhere) { current.pending.delete(key); current.count.elsewhere += 1; }
    const frame = pick.next;
    if (!frame) {
      if (current.importing) return;
      // The last group's photos reach the project a moment after the import ends: wait for them (about 2 s at most).
      if (pick.missing > 0 && current.waits < 20) { current.waits += 1; setTimeout(kick, 100); return; }
      finish(current);
      return;
    }
    const priority = liveAutoPriority(current);
    if (priority === null) return; // The import has the processor until Auto-pilot's share is back under its limit.
    const token = {};
    current.inFlight = token;
    current.pending.delete(frame.stableKey);
    const { projectKey } = current;
    void env.submit({
      title: words.batchTitle, kind: 'auto-edit', resource: 'cpu', priority, pauseable: false,
      // One row in Tasks for the whole queue, counting up: the next photo joins it before this one ends.
      group: { key: `autopilot:${projectKey}`, title: words.batchTitle },
      items: [{ id: frame.id, name: frame.filename }],
      snapshot: { projectId: projectKey },
      itemId: (item) => item.id, itemLabel: (item) => item.name,
      runItem: async (item, _, ctx) => {
        const began = env.now();
        let outcome: AutoEditOutcome | 'failed' = 'failed';
        try {
          outcome = await env.editPhoto(projectKey, item.id, ctx);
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
      if (result === 'cancelled' && run === current && !current.controller.signal.aborted) {
        halt();
        env.notice(words.batchStopped(current.count.edited));
        return;
      }
      // A photo stopped by the watchdog never reaches its own `finally` in time: free the queue here.
      settle(current, token, frame, 'failed');
    }).catch(() => settle(current, token, frame, 'failed'));
  };

  return {
    feed(projectKey, keys) {
      if (!keys.length) return;
      const current = start(projectKey);
      current.importing = true;
      add(current, keys);
      kick();
    },
    importEnded(projectKey, keys) {
      if (keys?.length) add(start(projectKey), keys);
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
      return current && (current.inFlight || current.pending.size) ? current.count.edited : null;
    },
  };
}
