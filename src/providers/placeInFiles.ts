/**
 * Settings › Place names › "Put the place in saved files": OFF unless the person turns it on (privacy: a saved file
 * travels, and its place says where the person was). Remembered on this device only. When on, saved JPEGs carry the
 * town, region and country in standard XMP fields (src/core/placeName.ts placeXmpFields); the GPS position itself is
 * never written.
 */
export const PLACE_IN_FILES_KEY = 'inflight.v3.placeInFiles.v1';

type Store = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
const defaultStore = (): Store => (typeof localStorage === 'undefined' ? null : localStorage);

/** On only when the person turned it on here. Anything else (nothing stored, storage refused) is off. */
export function readPlaceInFiles(storage: Store = defaultStore()): boolean {
  try { return storage?.getItem(PLACE_IN_FILES_KEY) === 'on'; } catch { return false; }
}

export function savePlaceInFiles(on: boolean, storage: Store = defaultStore()): boolean {
  try { storage?.setItem(PLACE_IN_FILES_KEY, on ? 'on' : 'off'); } catch { /* not remembered: stays as it was */ }
  return readPlaceInFiles(storage);
}
