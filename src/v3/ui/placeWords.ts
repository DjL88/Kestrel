/**
 * A photo's place in words, for Choose › This photo, Edit's info line and Share's {Place} overlay field. Always "Near …"
 * (the nearest town is where the photo was taken near, never exactly where). Unknown stays unknown: no GPS, nothing named
 * nearby, or the place table could not be read are each said plainly, and never written on a photo.
 */
import { placeWhere } from '../../core/placeName';
import { language } from '../../i18n/messages';
import type { V3Photo } from '../contract';
import { T, say } from './text';

type Placed = Pick<V3Photo, 'place' | 'exif'>;

/** "Near Rhayader, Powys", or null when no place is named (no GPS, not worked out yet, nothing nearby). */
export function placeLine(photo: Placed): string | null {
  const where = placeWhere(photo.place, language);
  return where ? say('placeNear', { where }) : null;
}

/** The place line for This photo: the place, or why it is unknown. */
export function placeStatus(photo: Placed): string {
  const line = placeLine(photo);
  if (line) return line;
  if (!photo.exif.gps) return T.placeNoGps;
  if (photo.place === undefined) return T.placeFinding;
  if (photo.place === null) return T.placeNotRead;
  return T.placeNoneNearby;
}

/** The {Place} overlay field: the person's own words for this photo win; else the worked-out place; else nothing. */
export function sharePlace(photo: Placed, own?: string | null): string | undefined {
  const typed = typeof own === 'string' ? own.replace(/\s+/g, ' ').trim() : '';
  return typed || placeLine(photo) || undefined;
}
