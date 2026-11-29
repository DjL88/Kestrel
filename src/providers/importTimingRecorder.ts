import {
  IMPORT_STAGES, createImportTimingLog, finishImportTimingLog, markImportWaiting, recordImportStage, summariseImportTimings,
  type ImportOutcome, type ImportStage, type ImportTimingLog, type ImportTimingSummary,
} from '../core/importTimings';
import { measureStep } from './previewTiming';

/**
 * The last import's step timings, held in memory for this session only (never stored or sent anywhere). Each step is
 * also recorded as a `performance.measure` named `inflight:import:<step>` for a browser trace or a test; only the last
 * import's measures are kept, so a long session's timeline does not grow with every photo. Recording never throws and
 * never changes what the import does.
 */
let current: ImportTimingLog | null = null;
let version = 0;
const listeners = new Set<() => void>();
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function tell(): void {
  version += 1;
  for (const listener of [...listeners]) { try { listener(); } catch { /* one listener must not stop the rest */ } }
}

/** Start a new log for an import of `picked` photos; it replaces the previous import's. */
export function beginImportTimings(picked: number, route: string): void {
  try {
    if (typeof performance !== 'undefined' && typeof performance.clearMeasures === 'function') {
      for (const stage of IMPORT_STAGES) performance.clearMeasures(`inflight:import:${stage}`);
    }
  } catch { /* an engine without clearMeasures keeps them */ }
  try { current = createImportTimingLog(picked, now(), route); } catch { current = null; }
  tell();
}

/** Close the running log. Steps that finish later (a read still in flight when the import stopped) are not added. */
export function endImportTimings(outcome: ImportOutcome, added: number): void {
  if (!current) return;
  try { finishImportTimingLog(current, outcome, added, now()); } catch { /* recording never breaks an import */ }
  tell();
}

/** The running import's task was paused or set aside for other tasks (true), or is working again (false). */
export function importTimingsWaiting(waiting: boolean): void {
  try { if (current) markImportWaiting(current, waiting, now()); } catch { /* recording never breaks an import */ }
}

function record(stage: ImportStage, start: number): void {
  const end = now();
  measureStep(`import:${stage}`, start);
  try { if (current) recordImportStage(current, stage, end - start); } catch { /* recording never breaks an import */ }
}

/** Record a step that was timed elsewhere, from its own clock readings (taken with `performance.now()`). */
export function recordImportSpan(stage: ImportStage, start: number, end: number): void {
  try {
    if (typeof performance !== 'undefined') performance.measure(`inflight:import:${stage}`, { start, end });
  } catch { /* an engine without measure options: nothing is recorded there */ }
  try { if (current) recordImportStage(current, stage, end - start); } catch { /* recording never breaks an import */ }
}

/** Start timing one import step; call the returned function when it ends (whether or not it worked). */
export function startImportStep(stage: ImportStage): () => void {
  const start = now();
  let done = false;
  return () => { if (!done) { done = true; record(stage, start); } };
}

/** Await one import step and record how long it took. The step's own result or error passes through unchanged. */
export async function timedImportStep<T>(stage: ImportStage, run: () => Promise<T>): Promise<T> {
  const start = now();
  try {
    return await run();
  } finally {
    record(stage, start);
  }
}

/** The last import's summary (still running or finished), or null when nothing was imported this session. */
export function lastImportTimings(): ImportTimingSummary | null {
  try { return current ? summariseImportTimings(current, now()) : null; } catch { return null; }
}

/** Changes when an import starts or finishes, so a screen showing the summary redraws (not on every step). */
export const importTimingsVersion = (): number => version;

export function subscribeImportTimings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** For tests: forget the last import. */
export function resetImportTimings(): void {
  current = null;
  tell();
}
