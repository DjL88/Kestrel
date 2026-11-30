/**
 * "Tap an area" in Edit › Masks: the subject outline pack (SAM 2.1 points, through the licence-gated door
 * src/providers/v3Models/sam21Outline.ts, loaded only when used) when it is usable here, else null and the Masks tab
 * uses the built-in similar-area selection. The browser specs' stand-in (engine/modelStubs.ts) answers on their pages.
 */
import { discArea, modelStubs } from '../engine/modelStubs';
import type { SelectionLike } from './adjustLogic';

export interface AreaTap { x: number; y: number; add: boolean }

type Door = typeof import('../../providers/v3Models/sam21Outline');
const loadDoor = (): Promise<Door> => import('../../providers/v3Models/sam21Outline');

/** Will taps be answered by the outline pack here (licence, switches, downloaded)? Never downloads. */
export async function tapAreaByPack(): Promise<boolean> {
  if (modelStubs()?.tap) return true;
  try { return await (await loadDoor()).tapAreaUsable(); } catch { return false; }
}

const bitmaps = new Map<string, Promise<ImageBitmap>>();
function bitmapOf(url: string): Promise<ImageBitmap> {
  let held = bitmaps.get(url);
  if (!held) {
    held = fetch(url).then((r) => r.blob()).then((blob) => createImageBitmap(blob));
    bitmaps.clear(); // one picture at a time: the photo on screen
    bitmaps.set(url, held);
    held.catch(() => bitmaps.delete(url));
  }
  return held;
}

/** The area for these taps from the outline pack, or null (not usable, nothing seen, failed). */
export async function packTapArea(url: string, key: string, taps: readonly AreaTap[]): Promise<SelectionLike | null> {
  const stubs = modelStubs();
  if (stubs?.tap) return discArea(taps);
  try {
    const door = await loadDoor();
    if (!(await door.tapAreaUsable())) return null;
    return await door.tapArea(await bitmapOf(url), key, taps);
  } catch {
    return null;
  }
}
