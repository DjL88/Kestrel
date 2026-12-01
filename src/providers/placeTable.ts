import { readPlaceTable, type CuratedSpot, type PlaceTable } from '../core/places';

/**
 * V2's offline place table (GeoNames cities1000, CC BY 4.0, `public/places/geonames-cities1000.bin`, about 4.4 MB, built
 * by tools/scene-tags/make_places.py) and the curated photo spots, read once per session and only when asked: V3 asks
 * only for a photo that has a GPS position, so a shoot without GPS never loads it. It is one of the app's own files,
 * so this works with no network; nothing about the photo leaves the device. Used by V2's scene tagger
 * (sceneTagger.ts) and V3's place names (src/v3/engine/placeNames.ts).
 */
export const PLACE_TABLE_URL = '/places/geonames-cities1000.bin';

export interface LoadedPlaces { places: PlaceTable; spots: CuratedSpot[] }

let table: Promise<LoadedPlaces | null> | null = null;

/** The place table, read once. A missing or damaged file means no place names this session, never a wrong one. */
export function loadPlaces(): Promise<LoadedPlaces | null> {
  table ??= (async () => {
    try {
      const [response, curated] = await Promise.all([fetch(PLACE_TABLE_URL), import('../assets/places/curated.json')]);
      if (!response.ok) return null;
      return { places: readPlaceTable(await response.arrayBuffer()), spots: curated.default.spots };
    } catch (error) {
      console.warn('Place names are not available', error);
      return null;
    }
  })();
  return table;
}

/** True once the table has been asked for (for tests: a shoot without GPS never asks). */
export const placesRequested = (): boolean => table !== null;
