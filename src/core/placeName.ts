/**
 * A photo's place in words, from its GPS position, worked out on this device with V2's offline place table
 * (src/core/places.ts: GeoNames cities1000, CC BY 4.0, and the small curated list of photo spots). No network.
 *
 * Honest by rule (CLAUDE.md "never overstate"): the nearest town is where the photo was taken NEAR, never AT, so the
 * words always say "Near …". A town is named only within PLACE_RADIUS_KM (10 km); further out, only the region (within
 * REGION_RADIUS_KM, 40 km); further still (out at sea, the middle of a desert) nothing is named. No GPS: unknown, never
 * guessed from anything else. Pure: no DOM, no fetch. Unit-tested in placeName.test.ts.
 */
import { countryName, distanceKm, nearestPlace, PLACE_RADIUS_KM, type CuratedSpot, type PlaceTable } from './places';

/** The place names for one GPS position. Every field is optional; an empty object means no named place nearby. */
export interface PlaceName {
  /** The nearest town or village of 1,000 people or more, within 10 km. */
  near?: string;
  /** Its region (county, state, province), when some place is within 40 km. */
  region?: string;
  /** ISO 3166 two-letter country code ("GB"), shown in words from the platform in the person's language. */
  country?: string;
  /** A curated photo spot whose circle the position is inside (the smallest one), e.g. "Cad West". */
  spot?: string;
}

/** The place names for a GPS position, or an empty object when nothing is close enough to name honestly. */
export function placeNameAt(table: PlaceTable, spots: readonly CuratedSpot[], latitude: number, longitude: number): PlaceName {
  if (!validPosition(latitude, longitude)) return {};
  const out: PlaceName = {};
  const nearest = nearestPlace(table, latitude, longitude);
  if (nearest) {
    if (nearest.km <= PLACE_RADIUS_KM) out.near = table.names[nearest.row];
    const { country, name } = table.regions[table.region[nearest.row]];
    if (name) out.region = name;
    if (/^[A-Z]{2}$/.test(country)) out.country = country;
  }
  const spot = spots
    .filter((s) => distanceKm(latitude, longitude, s.latitude, s.longitude) <= s.radiusKm)
    .sort((a, b) => a.radiusKm - b.radiusKm)[0];
  if (spot) out.spot = spot.name;
  return out;
}

/** A GPS position worth looking up: finite, on the globe, and not the 0,0 a camera writes when it had no fix. */
export function validPosition(latitude: unknown, longitude: unknown): boolean {
  return typeof latitude === 'number' && typeof longitude === 'number' && Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && !(latitude === 0 && longitude === 0);
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;
const tidy = (text: string | undefined) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '');

/** The parts, most specific first, with repeats left out ("Powys, Powys" never happens). */
function parts(place: PlaceName, country?: string): string[] {
  const out: string[] = [];
  for (const part of [place.spot, place.near, place.region, country].map(tidy)) {
    if (part && !out.some((have) => same(have, part))) out.push(part);
  }
  return out;
}

/**
 * Where, as a short list for "Near {where}": "Rhayader, Powys"; "Cad West, Corris, Gwynedd" at a photo spot; with no
 * town close enough, the region and the country ("Powys, United Kingdom"). Empty when nothing is named.
 */
export function placeWhere(place: PlaceName | null | undefined, language = 'en-GB'): string {
  if (!place) return '';
  const country = !place.near && !place.spot && place.country ? countryWord(place.country, language) : undefined;
  return parts(place, country).join(', ');
}

/** The key Choose's "Group by: Place" gathers photos by: the same words for the same place, whatever the language. */
export function placeGroupKey(place: PlaceName | null | undefined): string {
  return place ? parts(place).join(', ') : '';
}

/** The country in words, in a language, from the platform (never a raw code; undefined when the platform has none). */
export function countryWord(code: string, language: string): string | undefined {
  return /^[A-Z]{2}$/.test(code) ? countryName(`place.country.${code.toLowerCase()}`, language) : undefined;
}

/**
 * The standard XMP place fields (Photoshop / IPTC: City, State, Country) for a saved file. Only what the table names:
 * the curated spot is left out (its positions are hand-drawn), and the GPS position itself is never written.
 */
export function placeXmpFields(place: PlaceName | null | undefined, language = 'en-GB'): { city?: string; state?: string; country?: string } {
  if (!place) return {};
  const city = tidy(place.near), state = tidy(place.region);
  const country = place.country ? countryWord(place.country, language) : undefined;
  return { ...(city ? { city } : {}), ...(state ? { state } : {}), ...(country ? { country } : {}) };
}

const MAX_PART = 200;
/** A stored place read back: anything malformed is dropped (worked out again), never trusted. */
export function readPlaceName(value: unknown): PlaceName | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const out: PlaceName = {};
  for (const key of ['near', 'region', 'spot'] as const) {
    const text = v[key];
    if (text === undefined) continue;
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_PART) return null;
    out[key] = text;
  }
  if (v.country !== undefined) {
    if (typeof v.country !== 'string' || !/^[A-Z]{2}$/.test(v.country)) return null;
    out.country = v.country;
  }
  return out;
}
