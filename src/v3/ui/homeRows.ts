/**
 * What the home screen shows about the open shoot (owner-approved board "Add (home)", 1 Dec 2026), as pure functions so
 * the rules are tested: the Carry on card's cover and thumbnails, "Your subjects" and "Places".
 *
 * Honest by rule (CLAUDE.md "never overstate"): Your subjects lists only names a person typed or confirmed
 * (`subjectName.source === 'person'`); a model's guess waits in Choose to be checked and is never listed here. Places
 * come from the photo's own GPS, worked out on this device (src/core/placeName.ts), and say the town only where one is
 * near enough, else the region; nothing is listed for a photo with no place.
 */
import type { V3Photo } from '../contract';

type HomePhoto = Pick<V3Photo, 'id' | 'thumbUrl' | 'picked' | 'tier' | 'decision' | 'rating' | 'stage' | 'edit' | 'subjectName' | 'place'>;

/** One row of "Your subjects" or "Places": its name, how many photos, and one photo's thumbnail to show beside it. */
export interface HomeRow { name: string; count: number; thumbUrl: string | null }

/** Carry on: picks first, then the app's Best, then kept and starred photos, then the rest; measured photos only. */
export function carryOnPhotos<P extends HomePhoto>(photos: readonly P[], max = 7): P[] {
  const score = (photo: P) => (photo.picked ? 0 : photo.tier === 'best' ? 1 : photo.decision === 'keep' || photo.rating > 0 ? 2 : 3);
  return photos
    .map((photo, index) => ({ photo, index }))
    .filter(({ photo }) => photo.stage === 'measured' && !!photo.thumbUrl && photo.decision !== 'reject')
    .sort((a, b) => score(a.photo) - score(b.photo) || a.index - b.index)
    .slice(0, Math.max(0, max))
    .map(({ photo }) => photo);
}

function rows(photos: readonly HomePhoto[], nameOf: (photo: HomePhoto) => string | null, max: number): HomeRow[] {
  const found = new Map<string, HomeRow>();
  for (const photo of photos) {
    const name = nameOf(photo)?.trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase();
    const row = found.get(key);
    if (row) {
      row.count += 1;
      if (!row.thumbUrl && photo.thumbUrl) row.thumbUrl = photo.thumbUrl;
    } else found.set(key, { name, count: 1, thumbUrl: photo.thumbUrl ?? null });
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, Math.max(0, max));
}

/** Your subjects: names a person typed or confirmed, most photos first. A model's suggestion is never listed. */
export const homeSubjects = (photos: readonly HomePhoto[], max = 4): HomeRow[] =>
  rows(photos, (photo) => (photo.subjectName?.source === 'person' ? photo.subjectName.name : null), max);

/** Places: the nearby town, else the region, from each photo's own GPS; most photos first. */
export const homePlaces = (photos: readonly HomePhoto[], max = 3): HomeRow[] =>
  rows(photos, (photo) => photo.place?.near ?? photo.place?.region ?? null, max);
