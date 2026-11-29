import { isEdited } from './editedState';
import { rawJpegPairs } from './rawJpegPairs';
import { nextToReview } from './savedViews';
import type { PhotoFrame } from './types';

/**
 * The photos a project shows, in shoot order: photos still in the project, with the JPEG half of a RAW+JPEG pair left out
 * (it is shown once, as its RAW). The same set the photo grid, its "to review" count and "carry on reviewing" use, so
 * every count of what is left agrees with what the person sees. A virtual copy is shown as its own photo.
 */
export function shownFrames<T extends PhotoFrame>(frames: readonly T[]): T[] {
  const { rawOf } = rawJpegPairs(frames);
  return frames.filter((frame) => frame.removedAt == null && !rawOf.has(frame.id));
}

/**
 * Where a shoot has got to, in counts the project list and the launch welcome can say in words (preview 'shootMoments').
 * Pure: no DOM, React or storage. Counted over the photos shown (shownFrames), so a RAW+JPEG pair counts once, by its
 * RAW: a hidden JPEG left without a decision never keeps a project "to review".
 *
 * Exports are deliberately not counted: what is stored is only that a download was asked for, not that a file was written.
 */
export interface ProjectProgress {
  /** Photos shown in the project (a RAW+JPEG pair once). */
  shown: number;
  /** Shown photos with no decision yet: neither flagged nor set aside. */
  toReview: number;
  /** Shown photos with adjustments, local masks or a crop. */
  edited: number;
}

export function projectProgress(frames: readonly PhotoFrame[]): ProjectProgress {
  const shown = shownFrames(frames);
  let toReview = 0;
  let edited = 0;
  for (const frame of shown) {
    if (frame.decision !== 'keep' && frame.decision !== 'reject') toReview += 1;
    if (isEdited(frame)) edited += 1;
  }
  return { shown: shown.length, toReview, edited };
}

/**
 * What the project list says about a project's progress: 'all-decided' or the number still to review, then the number
 * edited when there are any. Null for a project with no photos (nothing to say) or when no progress is known.
 */
export type ProgressPart = { kind: 'toReview'; count: number } | { kind: 'allDecided' } | { kind: 'edited'; count: number };
export function progressParts(progress: Pick<ProjectProgress, 'shown' | 'toReview' | 'edited'> | null | undefined): ProgressPart[] | null {
  if (!progress || progress.shown <= 0) return null;
  const parts: ProgressPart[] = [progress.toReview > 0 ? { kind: 'toReview', count: progress.toReview } : { kind: 'allDecided' }];
  if (progress.edited > 0) parts.push({ kind: 'edited', count: progress.edited });
  return parts;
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
