/**
 * Undo and Redo for Choose's decisions: Keep, Set aside, Undecided and stars (owner: "cull undo"). V2 kept the same
 * history in its culling engine (`undoDecision` / `redoDecision` in src/core/cullingEngine.ts: one step per action,
 * a decision on several photos is one step, 200 steps kept, a new decision clears Redo). V3's engine has no decision
 * history, so Choose keeps it here, per engine, for the whole session (leaving Choose and coming back keeps it).
 *
 * Only the person's own decisions are recorded; Undo puts back exactly what was there before, including a pick that
 * Set aside took away. Nothing here decides on its own.
 */
import type { V3Decision, V3Engine, V3Photo } from '../contract';

/** What a decision changes on one photo. */
export interface CullState { decision: V3Decision; rating: number; picked: boolean }
export interface CullChange { id: string; before: CullState; after: CullState }
/** One action: one photo, or every ticked photo at once. */
export interface CullStep { changes: readonly CullChange[] }
export interface CullHistory { undo: readonly CullStep[]; redo: readonly CullStep[] }

/** As V2's culling engine. */
export const CULL_HISTORY_LIMIT = 200;
export const EMPTY_CULL_HISTORY: CullHistory = { undo: [], redo: [] };

const same = (a: CullState, b: CullState) => a.decision === b.decision && a.rating === b.rating && a.picked === b.picked;

export const cullStateOf = (photo: Pick<V3Photo, 'decision' | 'rating' | 'picked'>): CullState =>
  ({ decision: photo.decision, rating: photo.rating, picked: photo.picked });

/** What the engine makes of a decision: Set aside also takes the photo out of the picks (engine.ts `decideOne`). */
export const afterDecision = (before: CullState, decision: V3Decision): CullState =>
  ({ ...before, decision, picked: decision === 'reject' ? false : before.picked });

export const afterRating = (before: CullState, rating: number): CullState =>
  ({ ...before, rating: Math.max(0, Math.min(5, Math.round(rating))) });

/** A new step: changes that changed nothing are left out; Redo is cleared, as anywhere else. */
export function recordStep(history: CullHistory, step: CullStep): CullHistory {
  const changes = step.changes.filter((change) => !same(change.before, change.after));
  if (!changes.length) return history;
  return { undo: [...history.undo.slice(-(CULL_HISTORY_LIMIT - 1)), { changes }], redo: [] };
}

/** The step Undo takes back, and the history after it (the step moves to Redo). */
export function takeUndo(history: CullHistory): { step: CullStep; history: CullHistory } | null {
  const step = history.undo[history.undo.length - 1];
  if (!step) return null;
  return { step, history: { undo: history.undo.slice(0, -1), redo: [...history.redo, step] } };
}

export function takeRedo(history: CullHistory): { step: CullStep; history: CullHistory } | null {
  const step = history.redo[history.redo.length - 1];
  if (!step) return null;
  return { step, history: { undo: [...history.undo, step], redo: history.redo.slice(0, -1) } };
}

/**
 * Only the steps that still touch a photo here. Photo ids are never reused, so after the photos are cleared (another
 * project opened, a new one started) the old steps name no photo at all: they are dropped rather than "undone", and a
 * step that lost some of its photos keeps the rest. Undo then says "Nothing to undo" instead of claiming a change.
 */
export function keepLive(history: CullHistory, live: ReadonlySet<string>): CullHistory {
  let changed = false;
  const prune = (steps: readonly CullStep[]) => steps.flatMap((step) => {
    const changes = step.changes.filter((change) => live.has(change.id));
    if (changes.length === step.changes.length) return [step];
    changed = true;
    return changes.length ? [{ changes }] : [];
  });
  const undo = prune(history.undo);
  const redo = prune(history.redo);
  return changed ? { undo, redo } : history;
}

type CullEngine = Pick<V3Engine, 'setDecision' | 'setRating' | 'setPicked'>;

/** Put one photo back to `target`, from `now`: the decision first (Set aside unpicks), then stars, then the pick. */
export function applyCullState(engine: CullEngine, id: string, target: CullState, now: CullState): void {
  if (target.decision !== now.decision) engine.setDecision(id, target.decision);
  if (target.rating !== now.rating) engine.setRating(id, target.rating);
  const pickedNow = target.decision !== now.decision ? afterDecision(now, target.decision).picked : now.picked;
  if (target.picked !== pickedNow) engine.setPicked(id, target.picked);
}

/** Undo (or Redo, `forward`) one step on the engine, reading each photo's state now. */
export function applyStep(engine: CullEngine, step: CullStep, forward: boolean, stateNow: (id: string) => CullState | null): void {
  const changes = forward ? step.changes : [...step.changes].reverse();
  for (const change of changes) {
    const now = stateNow(change.id);
    if (now) applyCullState(engine, change.id, forward ? change.after : change.before, now);
  }
}

/** The engine as Choose's screens see it: decisions and stars are recorded, everything else goes straight through. */
export interface RecordingEngine extends V3Engine {
  /** Every decision made inside `run` is one step (a decision on every ticked photo). */
  group(run: () => void): void;
}

export function recordingEngine(engine: V3Engine, onStep: (step: CullStep) => void): RecordingEngine {
  let open: CullChange[] | null = null;
  const stateNow = (id: string): CullState | null => {
    const photo = engine.snapshot().photos.find((p) => p.id === id);
    return photo ? cullStateOf(photo) : null;
  };
  const note = (change: CullChange) => { if (open) open.push(change); else onStep({ changes: [change] }); };
  const wrapped = Object.create(engine) as RecordingEngine;
  wrapped.setDecision = (id: string, decision: V3Decision) => {
    const before = stateNow(id);
    engine.setDecision(id, decision);
    if (before) note({ id, before, after: afterDecision(before, decision) });
  };
  wrapped.setRating = (id: string, rating: number) => {
    const before = stateNow(id);
    engine.setRating(id, rating);
    if (before && Number.isFinite(rating)) note({ id, before, after: afterRating(before, rating) });
  };
  wrapped.group = (run: () => void) => {
    if (open) { run(); return; }
    open = [];
    try { run(); } finally {
      const changes = open;
      open = null;
      if (changes.length) onStep({ changes });
    }
  };
  return wrapped;
}

/** The session's history for an engine: kept while Choose is closed and opened again. */
const histories = new WeakMap<object, CullHistory>();
export const historyFor = (engine: object): CullHistory => histories.get(engine) ?? EMPTY_CULL_HISTORY;
export const saveHistoryFor = (engine: object, history: CullHistory) => { histories.set(engine, history); };
