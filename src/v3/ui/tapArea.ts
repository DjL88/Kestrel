/**
 * "Tap an area" in Edit › Masks: the subject outline pack (SAM 2.1 points, through the licence-gated door
 * src/providers/v3Models/sam21Outline.ts, loaded only when used) when it is usable here, else null and the Masks tab
 * uses the built-in similar-area selection. The photo is read once (the encoder, the slow step) when Tap an area is
 * turned on, so each tap only runs the decoder on that kept reading; the model's answer is then refined by our own
 * classical steps (src/core/tapMaskRefine.ts: the tapped pieces, holes filled, the edge tied to the photo).
 * Each step leaves a `performance.measure` (v3-tap-read, v3-tap-answer, v3-tap-refine) so a proof can time it.
 * The browser specs' stand-in (engine/modelStubs.ts) answers on their pages.
 */
import { refineTapMask } from '../../core/tapMaskRefine';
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

function timed<T>(name: string, start: number, value: T): T {
  try { performance.measure(name, { start, end: performance.now() }); } catch { /* timing is optional */ }
  return value;
}

/** The picture at `w` × `h`, RGBA, for the edge refinement (null where no canvas is available). */
function rgbaAt(bitmap: ImageBitmap, w: number, h: number): Uint8ClampedArray | null {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) return null;
  context.drawImage(bitmap, 0, 0, w, h);
  return context.getImageData(0, 0, w, h).data;
}

/**
 * Read the photo for taps now (when Tap an area is turned on), so the first tap is quick. True when the outline pack
 * holds a reading of it; false when the pack is not usable here or the reading failed (taps then use the built-in
 * selection). Never downloads.
 */
export async function readForTaps(url: string, key: string): Promise<boolean> {
  if (modelStubs()?.tap) return true;
  try {
    const door = await loadDoor();
    if (!(await door.tapAreaUsable())) return false;
    const bitmap = await bitmapOf(url);
    const start = performance.now();
    return timed('v3-tap-read', start, await door.readPhotoForTaps(bitmap, key));
  } catch {
    return false;
  }
}

/** The area for these taps from the outline pack, refined on the photo, or null (not usable, nothing seen, failed). */
export async function packTapArea(url: string, key: string, taps: readonly AreaTap[]): Promise<SelectionLike | null> {
  const stubs = modelStubs();
  if (stubs?.tap) return discArea(taps);
  try {
    const door = await loadDoor();
    if (!(await door.tapAreaUsable())) return null;
    const bitmap = await bitmapOf(url);
    let start = performance.now();
    const answer = timed('v3-tap-answer', start, await door.tapArea(bitmap, key, taps));
    if (!answer) return null;
    start = performance.now();
    const rgba = rgbaAt(bitmap, answer.mask.w, answer.mask.h);
    const refined = rgba ? refineTapMask(answer.mask, rgba, taps) : null;
    timed('v3-tap-refine', start, null);
    // The refinement found nothing left (every piece taken away): the model's own answer stands rather than nothing.
    return refined ? { mask: { w: refined.w, h: refined.h, data: refined.data, soft: refined.soft }, share: refined.coverage, refused: null } : answer;
  } catch {
    return null;
  }
}
