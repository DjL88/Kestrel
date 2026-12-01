/**
 * Which RAW develop a V3 job opens, and what size it may say the original is. Pure (the develops are passed in), so it
 * is unit-tested under Node (rawSource.test.ts).
 *
 * - Edits (review previews) open the half-size develop (`developRaw16HalfInBrowser`): each 2 × 2 sensor block becomes one
 *   pixel, several times faster than the full develop. The edit worker shrinks every picture to a WORKING_EDGE working
 *   copy anyway, so on any sensor whose half develop is at least that long the preview is the same size as before. A
 *   half develop a little shorter (down to HALF_MIN_EDGE, four fifths of the working copy: 12 and 16 MP sensors) is
 *   kept, because developing again at full size would make those edits slower than before for a slightly larger
 *   review picture. Only a half develop shorter than that (an old, small sensor) is developed again at full size, so a
 *   review picture is never more than a fifth shorter than it was. When a full develop of the photo has already given
 *   its size, that choice is made before developing, so the half develop is not run only to be thrown away.
 * - Sized to the screen (owner, 1 Dec 2026: "the full preview is still soft"): where the screen at Fit, even full screen,
 *   shows more device pixels than that (a 4K or 5K monitor), the working copy is that long (`workingEdgeFor`, up to
 *   MAX_WORKING_EDGE), so the picture at Fit is never an enlarged working copy when the develop is long enough. A half
 *   develop is kept when it is at least four fifths of that (`halfMinEdgeFor`, the same allowance as HALF_MIN_EDGE), so
 *   a big screen does not make every edit open run the full develop; a 24 MP half on a 4K screen is then about 7% short
 *   at Fit full screen (still longer than the 2560 px working copy before). A 1920 × 1080 screen at 150% (2880 × 1620 device pixels) shows a 3:2
 *   photo 2430 px long at Fit: 2560 already covers it, so nothing changes there.
 * - Exports always open the full develop. An export is never made from the half develop.
 * - The size said to the person ("Width × height of the developed original") is the full develop's size. The decoder
 *   gives it with every half develop (`fullSize`: the frame the full develop would have, turned as the camera was held,
 *   tested equal to the full develop on the CC0 samples), so Share's print planning, collage checks and the Local and
 *   Crop tools have the real size without a full develop. Never the half size, never a doubled guess.
 */

/** Long edge of the edit worker's working copy (the review pictures and every re-render come from it). */
export const WORKING_EDGE = 2560;

/**
 * Shortest long edge an edit keeps from the half develop (four fifths of WORKING_EDGE). A 16 MP sensor's half (2464 or
 * 2304 px) and a 12 MP sensor's (2120 px) are kept; a sensor under about 10 MP (half under 2048 px) is developed at full size.
 */
export const HALF_MIN_EDGE = 2048;

/**
 * Longest working copy an edit keeps for a large, dense screen (a 4K or 5K monitor shown the photo full screen). Each is
 * about 34 MB at 4096 × 2731, so the edit worker keeps fewer of them (editWorker.ts KEEP_WORKING_BYTES).
 */
export const MAX_WORKING_EDGE = 4096;

const longEdge = (size: PixelSize): number => Math.max(size.width, size.height);

export interface PixelSize { width: number; height: number }

const okSize = (size: PixelSize | null | undefined): size is PixelSize =>
  Boolean(size) && Number.isFinite(size!.width) && Number.isFinite(size!.height) && size!.width > 0 && size!.height > 0;

/**
 * The long edge a picture of `pixels`' shape has when fitted to the whole screen, in device pixels (`screen` is the
 * screen's size × devicePixelRatio), held either way up (a tablet turns). The most the picture can fill at Fit, even
 * full screen. 0 when either size is unknown.
 */
export function screenFitEdge(pixels: PixelSize | null | undefined, screen: PixelSize | null | undefined): number {
  if (!okSize(pixels) || !okSize(screen)) return 0;
  const fit = (w: number, h: number) => Math.min(w / pixels.width, h / pixels.height) * longEdge(pixels);
  return Math.ceil(Math.max(fit(screen.width, screen.height), fit(screen.height, screen.width)));
}

/**
 * The working copy's long edge for a picture of `pixels` on this screen: WORKING_EDGE, or more where the screen at Fit
 * would show more device pixels than that (never more than MAX_WORKING_EDGE or the picture itself), so the picture at
 * Fit is never enlarged by the screen. Unknown screen: WORKING_EDGE.
 */
export function workingEdgeFor(pixels: PixelSize | null | undefined, screen: PixelSize | null | undefined): number {
  const wanted = Math.min(MAX_WORKING_EDGE, Math.max(WORKING_EDGE, screenFitEdge(pixels, screen)));
  return okSize(pixels) ? Math.min(longEdge(pixels), wanted) : wanted;
}

/**
 * The shortest half develop an edit keeps: HALF_MIN_EDGE, or four fifths of the screen's Fit edge for this picture
 * (up to MAX_WORKING_EDGE) when that is longer. The same allowance HALF_MIN_EDGE gives against WORKING_EDGE: a half
 * develop a little short of the screen (a 24 MP sensor's 3024 px on a 4K screen's 3246) is kept, because developing
 * again at full size (about four times the pixels) would make every edit open slower for a slightly larger picture at
 * Fit. Only a half develop well short of the screen (16 MP on 4K, 24 MP on 5K) is developed again at full size.
 */
export function halfMinEdgeFor(fullPixels: PixelSize | null | undefined, screen: PixelSize | null | undefined): number {
  const fit = Math.min(MAX_WORKING_EDGE, screenFitEdge(fullPixels, screen));
  return Math.max(HALF_MIN_EDGE, Math.floor(fit * HALF_SHORTFALL));
}

/** How short of the wanted edge a kept half develop may be: four fifths (HALF_MIN_EDGE against WORKING_EDGE). */
export const HALF_SHORTFALL = HALF_MIN_EDGE / WORKING_EDGE;

/** Width and height from the head of a 16-bit picture in the decoder's layout (u32 width, u32 height, little-endian). */
export function rgb16Size(buffer: ArrayBuffer): PixelSize | null {
  if (buffer.byteLength < 8) return null;
  const view = new DataView(buffer);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** A half-size develop: the picture and the full develop's size (null only from a decoder too old to say). */
export interface HalfDeveloped {
  picture: ArrayBuffer;
  fullSize: PixelSize | null;
  /** What the develop settled for the whole frame, for the 100% view's region develop (regionDetail.ts); absent: none. */
  settings?: ArrayBuffer | null;
}

export interface RawDevelops {
  full: () => Promise<ArrayBuffer>;
  half: () => Promise<HalfDeveloped>;
}

export interface OpenedRaw {
  buffer: ArrayBuffer;
  /** Which develop the buffer came from. */
  develop: 'full' | 'half';
  /** The developed original's full size: the decoder's (or a remembered one); null only when an old decoder can't say. */
  pixels: PixelSize | null;
  /** The half develop's frame settings, for the 100% view's region develop (absent for a full develop, or an old decoder). */
  settings?: ArrayBuffer | null;
}

/**
 * Develop a RAW for an edit (`forExport` false: half size, full instead if the half would be shorter than HALF_MIN_EDGE)
 * or an export (`forExport` true: always full). `knownFull` is a full size remembered from an earlier full develop of
 * this photo; when it says the half would be too short, the full develop runs alone.
 */
export async function developRawFor(
  forExport: boolean, develops: RawDevelops, knownFull: PixelSize | null = null, screen: PixelSize | null = null,
): Promise<OpenedRaw> {
  const halfTooShort = knownFull !== null && Math.floor(longEdge(knownFull) / 2) < halfMinEdgeFor(knownFull, screen);
  if (!forExport && !halfTooShort) {
    const { picture: buffer, fullSize, settings } = await develops.half();
    const size = rgb16Size(buffer);
    // Long enough for the working copy on this screen, or unreadable here (the edit worker reports a bad picture plainly).
    if (!size || longEdge(size) >= halfMinEdgeFor(fullSize ?? knownFull ?? size, screen)) return { buffer, develop: 'half', pixels: fullSize ?? knownFull, ...(settings ? { settings } : {}) };
    // Too short: a small sensor, developed at full size (the engine then remembers its size, so next time is one develop).
  }
  const buffer = await develops.full();
  return { buffer, develop: 'full', pixels: rgb16Size(buffer) };
}
