/**
 * Which photos the Choose grid shows, in which order, and the order of the picks list. Pure, works on the contract types only.
 *
 * The main status choices: Best of bursts, Good, To look at, Your choice, Picked, All (owner, 30 Nov: "50 best, but 150 landed in best",
 * so the measured tier and the picks to edit are told apart). Additional choices include Kept, Set aside, the camera's own
 * rating (★1 or more … ★5) and its reject mark. "Your choice" is the person's keeps and stars plus the camera's own rating or protect mark read
 * from the file: it never changes the measured tier, and a camera reject mark is information only.
 */
import type { V3EditStatus, V3Photo } from '../contract';
import { nextToReview } from '../../core/savedViews';
import { searchByWords } from '../../core/wordSearch';
import { matchesTagQuery, splitTagQuery } from '../../core/keywordsCollections';

export type CameraFilter = 'camera1' | 'camera2' | 'camera3' | 'camera4' | 'camera5' | 'cameraRejected';
/** At least N stars: your own, else the camera's (the same rule as the Stars sort). */
export type StarFilter = 'stars1' | 'stars2' | 'stars3' | 'stars4' | 'stars5';
export type ChooseFilter = 'best' | 'good' | 'review' | 'yours' | 'all' | 'kept' | 'setAside' | 'undecided' | 'picks' | StarFilter | CameraFilter;

/** The main status choices, in order. */
export const CHOOSE_CHIPS: readonly ChooseFilter[] = ['best', 'good', 'review', 'yours', 'picks', 'all'];
/** Additional decision filters. */
export const MORE_FILTERS: readonly ChooseFilter[] = ['kept', 'setAside', 'undecided'];
/** At least N stars, yours or else the camera's. */
export const STAR_FILTERS: readonly StarFilter[] = ['stars1', 'stars2', 'stars3', 'stars4', 'stars5'];
/** The camera's own marks, read from the file (information only: they never set a decision). */
export const CAMERA_FILTERS: readonly CameraFilter[] = ['camera1', 'camera2', 'camera3', 'camera4', 'camera5', 'cameraRejected'];
export const CHOOSE_FILTERS: readonly ChooseFilter[] = [...CHOOSE_CHIPS, ...MORE_FILTERS, ...STAR_FILTERS, ...CAMERA_FILTERS];
/** The stars a camera filter asks for (that many or more), or 0 for the reject mark. */
export const cameraFilterStars = (filter: CameraFilter): number => (filter === 'cameraRejected' ? 0 : Number(filter.slice(6)));

export type ChooseSort = 'shoot' | 'time' | 'rating' | 'best';
export const CHOOSE_SORTS: readonly ChooseSort[] = ['shoot', 'time', 'rating', 'best'];

type ChoicePhoto = Pick<V3Photo, 'decision' | 'rating'> & { exif?: Pick<V3Photo['exif'], 'cameraRating' | 'cameraFlag'> };
type FilterPhoto = Pick<V3Photo, 'id' | 'tier' | 'decision' | 'picked' | 'groupId' | 'groupRank' | 'groupSize' | 'rating'>
  & { exif?: Pick<V3Photo['exif'], 'cameraRating' | 'cameraFlag'> };

/** A camera rating the file carries, 1..5, else 0 (unknown stays unknown, and 0 stars is not a choice). */
export function cameraStars(photo: { exif?: Pick<V3Photo['exif'], 'cameraRating'> }): number {
  const value = photo.exif?.cameraRating;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : 0;
}

/** The stars a photo counts as having: your own when you gave some, else the camera's (0 when neither). */
export const photoStars = (photo: Pick<V3Photo, 'rating'> & { exif?: Pick<V3Photo['exif'], 'cameraRating'> }): number =>
  (photo.rating > 0 ? photo.rating : cameraStars(photo));

/**
 * "Your choice": kept, starred here, or rated (one star or more) or protected in the camera. The same rule as the
 * engine's pick order (src/v3/engine/helpers.ts `isYourChoice`; logic.test.ts checks they agree). Set aside is never a choice.
 */
export function isYourChoice(photo: ChoicePhoto): boolean {
  if (photo.decision === 'reject') return false;
  return photo.decision === 'keep' || photo.rating > 0 || cameraStars(photo) > 0 || photo.exif?.cameraFlag === 'protected';
}

export function matchesFilter(photo: FilterPhoto, filter: ChooseFilter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'best': return photo.tier === 'best';
    case 'good': return photo.tier === 'good';
    case 'review': return photo.tier === 'review';
    case 'yours': return isYourChoice(photo);
    case 'kept': return photo.decision === 'keep';
    case 'setAside': return photo.decision === 'reject';
    case 'undecided': return photo.decision === null;
    case 'stars1': case 'stars2': case 'stars3': case 'stars4': case 'stars5':
      return photoStars(photo) >= Number(filter.slice(5));
    case 'picks': return photo.picked;
    case 'cameraRejected': return photo.exif?.cameraFlag === 'rejected';
    case 'camera1': case 'camera2': case 'camera3': case 'camera4': case 'camera5':
      return cameraStars(photo) >= cameraFilterStars(filter);
    default: return true;
  }
}

/**
 * The photos to show. With `stackBursts`, a burst shows only its best frame (rank 0) unless it is the burst the person
 * opened (`openGroup`). A burst whose best frame is filtered out still shows its best remaining frame, so a filter
 * never hides a matching photo just because of grouping. `accept` applies any additional active filters (search,
 * subject, client picks) before that representative is chosen, including for an open burst.
 *
 * `keep` is the selected photo: when it is a frame of a folded burst, it stays that stack's visible tile, whatever the
 * ranking says. Otherwise the stack's cover could change under it (the ranking settles after "All measured") and fold
 * the selected photo away: no tile would show as selected, and Space or the large view would act on a photo nobody can
 * see. The tile still says "Burst of N", and the side panel says which frame of the burst it is.
 */
export function visiblePhotos<P extends FilterPhoto>(
  photos: readonly P[], filter: ChooseFilter, stackBursts: boolean, openGroup: string | null, keep: string | null = null,
  accept: (photo: P) => boolean = () => true,
): P[] {
  const matching = photos.filter((photo) => matchesFilter(photo, filter) && accept(photo));
  if (!stackBursts) return matching;
  const shown = new Map<string, P>();
  for (const photo of matching) {
    if (photo.groupSize <= 1 || photo.groupId === openGroup) continue;
    const current = shown.get(photo.groupId);
    if (current && current.id === keep) continue;
    if (!current || photo.id === keep || photo.groupRank < current.groupRank) shown.set(photo.groupId, photo);
  }
  return matching.filter((photo) => photo.groupSize <= 1 || photo.groupId === openGroup || shown.get(photo.groupId) === photo);
}

/** How many photos are measured best: what the tiles say, what "Best of bursts" counts, and the header's "N best". */
export const bestCount = (photos: readonly Pick<V3Photo, 'tier'>[]) => photos.reduce((n, photo) => n + (photo.tier === 'best' ? 1 : 0), 0);

export function filterCounts(photos: readonly FilterPhoto[]): Record<ChooseFilter, number> {
  const counts = Object.fromEntries(CHOOSE_FILTERS.map((f) => [f, 0])) as Record<ChooseFilter, number>;
  for (const photo of photos) for (const filter of CHOOSE_FILTERS) if (matchesFilter(photo, filter)) counts[filter] += 1;
  return counts;
}

type SortPhoto = Pick<V3Photo, 'rating'> & { exif?: Pick<V3Photo['exif'], 'takenAt' | 'cameraRating'>; measures?: { score: number } | null };

/**
 * Photos in the chosen order. `order` is each photo's place in the shoot (import order), used for ties so the order
 * never jumps. Stars: the person's own, else the camera's; best first: the measured score (unmeasured last).
 */
export function sortPhotos<P extends SortPhoto>(photos: readonly P[], sort: ChooseSort, order: (photo: P) => number): P[] {
  const list = photos.slice();
  const byOrder = (a: P, b: P) => order(a) - order(b);
  const time = (p: P) => (typeof p.exif?.takenAt === 'number' && Number.isFinite(p.exif.takenAt) ? p.exif.takenAt : Infinity);
  const stars = photoStars;
  switch (sort) {
    case 'time': return list.sort((a, b) => (time(a) - time(b)) || byOrder(a, b));
    case 'rating': return list.sort((a, b) => (stars(b) - stars(a)) || byOrder(a, b));
    case 'best': return list.sort((a, b) => ((b.measures?.score ?? -1) - (a.measures?.score ?? -1)) || byOrder(a, b));
    default: return list.sort(byOrder);
  }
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

/** "Your N choices go in first (a kept here, b rated in the camera)": the person's own, and the camera's only. */
export function choiceSummary(photos: readonly ChoicePhoto[]): { total: number; here: number; camera: number } {
  let total = 0, here = 0, camera = 0;
  for (const photo of photos) {
    if (!isYourChoice(photo)) continue;
    total += 1;
    if (photo.decision === 'keep' || photo.rating > 0) here += 1; else camera += 1;
  }
  return { total, here, camera };
}

type SearchPhoto = Pick<V3Photo, 'id' | 'name' | 'keywords' | 'collections'> & { exif?: Pick<V3Photo['exif'], 'make' | 'model' | 'lens'> };

/** What a search found: the photo ids, and whether they hold only some of the words (said, never a silent guess). */
export interface ChooseSearch { ids: ReadonlySet<string>; partial: boolean; partialTerms: readonly string[] }

/**
 * Search by file name, camera, lens and keywords with V2's word search (`src/core/wordSearch.ts`): "z 8 600" finds the Z 8 frames
 * taken with the 600 mm. A blank query is no search (null). When no photo holds every word, the photos holding the most
 * of them are found and `partial` says so.
 */
export function searchPhotos(photos: readonly SearchPhoto[], query: string): ChooseSearch | null {
  if (!query.trim()) return null;
  // `keyword:Birds` (a parent finds its children) and `in:"Trip 2026"` (a collection) narrow first; the rest are words.
  const tags = splitTagQuery(query);
  const tagged = tags.keywords.length > 0 || tags.collections.length > 0;
  const pool = tagged ? photos.filter((photo) => matchesTagQuery(photo, tags)) : photos;
  const all = (): ChooseSearch => ({ ids: new Set(pool.map((photo) => photo.id)), partial: false, partialTerms: [] });
  if (tagged && !tags.rest) return all();
  const items = pool.map((photo) => ({
    id: photo.id,
    text: [photo.name, photo.exif?.make, photo.exif?.model, photo.exif?.lens, ...(photo.keywords ?? [])].filter(Boolean).join(' '),
  }));
  const outcome = searchByWords(items, tagged ? tags.rest : query);
  if (!outcome.terms.length) return tagged ? all() : null;
  const partial = outcome.complete.length === 0 && outcome.partial.length > 0;
  return { ids: new Set(partial ? outcome.partial : outcome.complete), partial, partialTerms: partial ? outcome.partialTerms : [] };
}

/**
 * The next (or previous) photo still to decide, in the order shown: V2's "Next photo to review" (`nextToReview` in
 * `src/core/savedViews.ts`). Never wraps round: null at the end, so the person is told rather than sent back to the start.
 */
export function nextUndecided<P extends Pick<V3Photo, 'id' | 'decision'>>(shown: readonly P[], currentId: string | null, delta: 1 | -1): P | null {
  const found = nextToReview(shown.map((photo) => ({ id: photo.id, decision: photo.decision ?? 'unreviewed' })), currentId, delta);
  return found ? shown.find((photo) => photo.id === found.id) ?? null : null;
}
