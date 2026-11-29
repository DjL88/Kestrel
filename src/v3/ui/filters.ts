/**
 * Which photos the Choose grid shows, and the order of the picks list. Pure, works on the contract types only.
 */
import type { V3EditStatus, V3Photo } from '../contract';

export type ChooseFilter = 'all' | 'best' | 'good' | 'review' | 'kept' | 'rejected' | 'picks';

export const CHOOSE_FILTERS: readonly ChooseFilter[] = ['all', 'best', 'good', 'review', 'kept', 'rejected', 'picks'];

type FilterPhoto = Pick<V3Photo, 'id' | 'tier' | 'decision' | 'picked' | 'groupId' | 'groupRank' | 'groupSize'>;

export function matchesFilter(photo: FilterPhoto, filter: ChooseFilter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'best': return photo.tier === 'best';
    case 'good': return photo.tier === 'good';
    case 'review': return photo.tier === 'review';
    case 'kept': return photo.decision === 'keep';
    case 'rejected': return photo.decision === 'reject';
    case 'picks': return photo.picked;
    default: return true;
  }
}

/**
 * The photos to show. With `stackBursts`, a burst shows only its best frame (rank 0) unless it is the burst the person
 * opened (`openGroup`). A burst whose best frame is filtered out still shows its best remaining frame, so a filter
 * never hides a matching photo just because of grouping.
 */
export function visiblePhotos<P extends FilterPhoto>(photos: readonly P[], filter: ChooseFilter, stackBursts: boolean, openGroup: string | null): P[] {
  const matching = photos.filter((photo) => matchesFilter(photo, filter));
  if (!stackBursts) return matching;
  const shown = new Map<string, P>();
  for (const photo of matching) {
    if (photo.groupSize <= 1 || photo.groupId === openGroup) continue;
    const current = shown.get(photo.groupId);
    if (!current || photo.groupRank < current.groupRank) shown.set(photo.groupId, photo);
  }
  return matching.filter((photo) => photo.groupSize <= 1 || photo.groupId === openGroup || shown.get(photo.groupId) === photo);
}

export function filterCounts(photos: readonly FilterPhoto[]): Record<ChooseFilter, number> {
  const counts = { all: 0, best: 0, good: 0, review: 0, kept: 0, rejected: 0, picks: 0 } as Record<ChooseFilter, number>;
  for (const photo of photos) for (const filter of CHOOSE_FILTERS) if (matchesFilter(photo, filter)) counts[filter] += 1;
  return counts;
}

/** Picks, best first (the engine edits in that order), then by their place in the shoot. */
export function picksInOrder<P extends Pick<V3Photo, 'picked' | 'measures'>>(photos: readonly P[]): P[] {
  return photos
    .map((photo, order) => ({ photo, order }))
    .filter(({ photo }) => photo.picked)
    .sort((a, b) => (b.photo.measures?.score ?? -1) - (a.photo.measures?.score ?? -1) || a.order - b.order)
    .map(({ photo }) => photo);
}

/** An edit waiting in the queue or under way. */
export const isEditing = (status: V3EditStatus) => status === 'queued' || status === 'developing' || status === 'editing';

/** A finished edit: ready to check or deliberately left as shot. */
export const isSettled = (status: V3EditStatus) => status === 'ready' || status === 'left-as-shot';

/** Picks that can be exported by default: every pick whose edit has settled. */
export const exportableByDefault = (photo: Pick<V3Photo, 'picked' | 'edit'>) => photo.picked && isSettled(photo.edit.status);
