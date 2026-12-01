/**
 * A photo's place names from its GPS position, on this device (owner, 1 Dec 2026: "yes please include the placenames").
 * V2's offline place table (src/providers/placeTable.ts) is read only when a photo has GPS, once a session; the names
 * come from src/core/placeName.ts. No network, nothing about the photo leaves the device. The processing service may
 * use the same core module, but the app never needs it for a place name.
 */
import { placeNameAt } from '../../core/placeName';
import { loadPlaces } from '../../providers/placeTable';
import type { V3Exif, V3Place } from '../contract';

/** The place names for a GPS position, or null when the table could not be read this session (unknown, not "nowhere"). */
export async function placeFor(gps: NonNullable<V3Exif['gps']>): Promise<V3Place | null> {
  const loaded = await loadPlaces();
  if (!loaded) return null;
  return placeNameAt(loaded.places, loaded.spots, gps.latitude, gps.longitude);
}
