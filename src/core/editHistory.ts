import type { PhotoFrame } from './types';
import { DETAIL_CONTROLS, TONE_CONTROLS, type PhotoEdit } from './photoEdits';
import type { PhotoFraming } from './photoFraming';

/** Overlays are metadata, never pixel replacements. Old history snapshots may not have this field. */
type Snapshot = { overlayRecorded?: true; edit?: PhotoEdit; framing?: PhotoFraming; overlay?: PhotoFrame['overlay']; formatSplits?: PhotoFrame['formatSplits'] };
export type EditKind = 'light' | 'warmth' | 'colour' | 'adjustments' | 'tone' | 'detail' | 'mask' | 'crop' | 'rotation' | 'straighten';

export const MAX_EDIT_HISTORY_STEPS = 60;

/** Who made a step that the person did not make slider by slider, and Auto's own plain-language reasons. Shown in History. */
export interface EditWhy { by: 'auto' | 'lightroom'; notes?: string[] }
export const MAX_WHY_NOTES = 8;
export function validWhy(value: unknown): value is EditWhy {
  if (!value || typeof value !== 'object') return false;
  const why = value as Record<string, unknown>;
  return (why.by === 'auto' || why.by === 'lightroom') && (why.notes === undefined ||
    (Array.isArray(why.notes) && why.notes.length <= MAX_WHY_NOTES && why.notes.every((note) => typeof note === 'string' && note.length <= 400)));
}

export interface EditHistory {
  cursor: number;
  steps: { kind: EditKind; before: Snapshot; after: Snapshot; at: number; why?: EditWhy }[];
  /** Number of older edit steps compacted away; step zero is then NOT the imported Original. */
  discarded?: number;
}

function classify(before: Snapshot, after: Snapshot): EditKind {
  if (JSON.stringify(before.framing) !== JSON.stringify(after.framing)) {
    if ((before.framing?.turns ?? 0) !== (after.framing?.turns ?? 0)) return 'rotation';
    if ((before.framing?.straighten ?? 0) !== (after.framing?.straighten ?? 0)) return 'straighten';
    return 'crop';
  }
  if (JSON.stringify(before.edit?.masks ?? []) !== JSON.stringify(after.edit?.masks ?? [])) return 'mask';
  // Reuse the existing validated 'adjustments' kind for backwards-compatible backups.
  // The UI recognises an overlay-only step from its snapshots and labels it accordingly.
  if (JSON.stringify(before.overlay) !== JSON.stringify(after.overlay) ||
      JSON.stringify(before.formatSplits) !== JSON.stringify(after.formatSplits)) return 'adjustments';
  const fields = (['exposure', 'warmth', 'colour', ...TONE_CONTROLS.map(({ key }) => key), ...DETAIL_CONTROLS.map(({ key }) => key), 'denoise', 'denoiseLuminance'] as const).filter((field) =>
    (before.edit?.[field] ?? 0) !== (after.edit?.[field] ?? 0));
  if (fields.length !== 1) return 'adjustments';
  if (fields[0] === 'exposure') return 'light';
  if (fields[0] === 'warmth' || fields[0] === 'colour') return fields[0];
  return fields[0] === 'denoise' || fields[0] === 'denoiseLuminance' || DETAIL_CONTROLS.some(({ key }) => key === fields[0]) ? 'detail' : 'tone';
}

/**
 * Record an edit as a History step. Quick edits of the same kind (within 550 ms) normally merge into one step, so a slider
 * drag is one Undo. `ownStep` keeps this edit as its own step, never merged into the one before (a brush stroke).
 */
export function recordEdit(frame: PhotoFrame, patch: Snapshot, at: number, why?: EditWhy, ownStep = false): PhotoFrame {
  // Preserve legacy two-frame projects when adding an unrelated edit:
  // old catalogues stored a top-level splitFrames flag, not formatSplits.
  // Record a real per-format baseline (or an explicit empty one) so Undo,
  // Redo and checkpoint jumps can restore their state after JSON reopening.
  const legacyOffset = typeof frame.splitPanOffset === 'number' && Number.isFinite(frame.splitPanOffset)
    ? Math.max(-25, Math.min(25, frame.splitPanOffset)) : 0;
  const effectiveFormatSplits = frame.formatSplits ??
    (frame.splitFrames === true ? { 'orig-3x2': { enabled: true, offset: legacyOffset } } : {});
  const before: Snapshot = { overlayRecorded: true, edit: frame.edit, framing: frame.framing, overlay: frame.overlay,
    formatSplits: effectiveFormatSplits };
  const after = { ...before, ...patch };
  if (JSON.stringify(before) === JSON.stringify(after)) return frame;
  const history = frame.editHistory;
  const steps = history ? history.steps.slice(0, history.cursor) : [];
  const kind = classify(before, after);
  const last = steps.at(-1);
  const isOverlayChange = JSON.stringify(before.overlay) !== JSON.stringify(after.overlay);
  const lastOverlayChange = last && JSON.stringify(last.before.overlay) !== JSON.stringify(last.after.overlay);
  const isSplitChange = JSON.stringify(before.formatSplits) !== JSON.stringify(after.formatSplits);
  const lastSplitChange = last && JSON.stringify(last.before.formatSplits) !== JSON.stringify(last.after.formatSplits);
  // Both use the backwards-compatible 'adjustments' kind, but a watermark must
  // never swallow a separate tone/edit step when the person acts quickly.
  const note = why && validWhy(why) ? { why: { by: why.by, ...(why.notes?.length ? { notes: why.notes.slice(0, MAX_WHY_NOTES) } : {}) } } : {};
  // A step Auto or an import made is always its own step, so History can say why and one Undo takes it back.
  if (!ownStep && !why && !last?.why && last && history?.cursor === history?.steps.length && last.kind === kind &&
      isOverlayChange === lastOverlayChange && !isSplitChange && !lastSplitChange &&
      at >= last.at && at - last.at < 550) {
    steps.pop();
    if (JSON.stringify(last.before) !== JSON.stringify(after)) steps.push({ kind, before: last.before, after, at });
  } else {
    steps.push({ kind, before, after, at, ...note });
  }
  const discarded = Math.max(0, history?.discarded ?? 0) + Math.max(0, steps.length - MAX_EDIT_HISTORY_STEPS);
  const retained = steps.slice(-MAX_EDIT_HISTORY_STEPS);
  const { overlayRecorded: _recorded, ...live } = after;
  return { ...frame, ...live, focusPoint: before.framing === after.framing ? frame.focusPoint : undefined,
    editHistory: { steps: retained, cursor: retained.length, ...(discarded ? { discarded } : {}) } };
}

export function stepEdit(frame: PhotoFrame, direction: -1 | 1): PhotoFrame {
  const history = frame.editHistory;
  if (!history) return frame;
  const index = direction === -1 ? history.cursor - 1 : history.cursor;
  const step = history.steps[index];
  if (!step) return frame;
  const recipe = direction === -1 ? step.before : step.after;
  return {
    ...frame, edit: recipe.edit, framing: recipe.framing,
    // A pre-migration step recorded no overlay: keep the current one, never manufacture an old state.
    ...((recipe.overlayRecorded === true || 'overlay' in recipe) ? { overlay: recipe.overlay } : {}),
    // Older checkpoints without split metadata cannot invent an old state.
    ...('formatSplits' in recipe ? { formatSplits: recipe.formatSplits } : {}),
    focusPoint: JSON.stringify(frame.framing) === JSON.stringify(recipe.framing) ? frame.focusPoint : undefined,
    editHistory: { ...history, cursor: history.cursor + direction },
  };
}

/** The recipe as it stood with this many steps applied. Zero is the original, before any edit. */
export function recipeAt(history: EditHistory, cursor: number): Snapshot | undefined {
  if (!history.steps.length) return undefined;
  const at = Math.max(0, Math.min(history.steps.length, cursor));
  return at === 0 ? history.steps[0].before : history.steps[at - 1].after;
}

/** Restore the photo to how it was after the given number of steps. Later steps stay available to redo. */
export function jumpToStep(frame: PhotoFrame, cursor: number): PhotoFrame {
  const history = frame.editHistory;
  if (!history) return frame;
  const at = Math.max(0, Math.min(history.steps.length, cursor));
  const recipe = recipeAt(history, at);
  if (!recipe || at === history.cursor) return frame;
  return {
    ...frame, edit: recipe.edit, framing: recipe.framing,
    ...((recipe.overlayRecorded === true || 'overlay' in recipe) ? { overlay: recipe.overlay } : {}),
    // Older checkpoints without split metadata cannot invent an old state.
    ...('formatSplits' in recipe ? { formatSplits: recipe.formatSplits } : {}),
    focusPoint: JSON.stringify(frame.framing) === JSON.stringify(recipe.framing) ? frame.focusPoint : undefined,
    editHistory: { ...history, cursor: at },
  };
}
