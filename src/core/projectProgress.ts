import { computeCullCounts } from './cullingEngine';
import { isEdited } from './editedState';
import { nextToReview } from './savedViews';
import type { PhotoFrame } from './types';

/**
 * Where a shoot has got to, in counts the project list and the launch welcome can say in words (preview 'shootMoments').
 * Pure: no DOM, React or storage. Photos taken out of the project are not counted; a virtual copy counts as its own
 * photo, as the project list's photo count already does.
 *
 * Exports are deliberately not counted: what is stored is only that a download was asked for, not that a file was written.
 */
export interface ProjectProgress {
  /** Every photo still in the project (the same number as the project list's photo count). */
  all: number;
  /** Photos with no decision yet: neither flagged nor set aside. */
  toReview: number;
  /** Photos with adjustments, local masks or a crop. */
  edited: number;
}

export function projectProgress(frames: readonly Pick<PhotoFrame, 'removedAt' | 'decision' | 'edit' | 'framing'>[]): ProjectProgress {
  const live = frames.filter((frame) => frame.removedAt == null);
  const counts = computeCullCounts(live as PhotoFrame[]);
  return { all: counts.all, toReview: counts.unreviewed, edited: live.filter((frame) => isEdited(frame)).length };
}

/**
 * The photo "carry on reviewing" opens on, from the photos in the order the person sees them. The photo they had open
 * stays when it still has no decision; otherwise the next photo after it still to review, then the first one before it.
 * With none left to review (or nothing shown), the photo they had open: nothing is ever guessed.
 */
export function carryOnReviewingId(shown: readonly { id: string; decision: string }[], savedId: string | null | undefined): string | null {
  const saved = shown.find((photo) => photo.id === savedId);
  if (saved && saved.decision === 'unreviewed') return saved.id;
  const target = (saved ? nextToReview(shown, saved.id, 1) : null) ?? nextToReview(shown, null, 1);
  return target?.id ?? savedId ?? null;
}
