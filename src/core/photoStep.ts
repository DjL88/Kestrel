/**
 * Stepping to the next or previous photo in the order shown (the filmstrip's list, so its filters are respected).
 * Pure: it only says which photo to show next. Nothing about a photo is changed here.
 */
import { nextToReview } from './savedViews';

/**
 * 'next': the neighbouring photo, whatever its decision. 'to-review': the nearest photo in that direction with no flag
 * or set aside yet (Settings > Keyboard, "the next photo still to review"), so a re-cull skips photos already decided.
 */
export type PhotoStepMode = 'next' | 'to-review';

/** What the window event 'inflight:photo-step' carries. No mode: a plain step. */
export interface PhotoStepDetail {
  delta: 1 | -1;
  mode?: PhotoStepMode;
}

export type PhotoStepResult<T> =
  | { kind: 'move'; photo: T }
  /** Already at the end of the list in that direction (plain steps stop at the end; they never wrap round). */
  | { kind: 'stay' }
  /** 'to-review' only: nothing still to review lies in that direction. The photo stays and the person is told. */
  | { kind: 'none-to-review' };

export function photoStepTarget<T extends { id: string; decision: string }>(
  shown: readonly T[], currentId: string | null | undefined, delta: 1 | -1, mode: PhotoStepMode = 'next',
): PhotoStepResult<T> {
  if (shown.length === 0) return { kind: 'stay' };
  if (mode === 'to-review') {
    // nextToReview starts after the current photo, so it never returns the photo already shown.
    const target = nextToReview(shown, currentId, delta);
    return target ? { kind: 'move', photo: target } : { kind: 'none-to-review' };
  }
  const index = shown.findIndex((photo) => photo.id === currentId);
  const next = shown[Math.min(shown.length - 1, Math.max(0, index < 0 ? (delta === 1 ? 0 : shown.length - 1) : index + delta))];
  return next && next.id !== currentId ? { kind: 'move', photo: next } : { kind: 'stay' };
}
