/**
 * Choose a sensor develop for V3 without enlarging an undersized half develop to fill the display.
 * The half develop is the fast path only when it covers Fit in device pixels. Otherwise use the full
 * sensor develop, remembering its size so later opens skip the insufficient half path altogether.
 * Exports always develop full size. Unknown screen sizes retain the conservative 2048 px minimum.
 * Full size always comes from the decoder, never from doubling a preview's dimensions.
 */

/** Long edge of the edit worker's working copy (the review pictures and every re-render come from it). */
export const WORKING_EDGE = 2560;

/**
 * Minimum half-develop edge when display demand is smaller or unknown. Larger screens require
 * their actual fitted device-pixel edge; a half develop is never stretched to meet that demand.
 */
export const HALF_MIN_EDGE = 2048;

/**
 * Longest working copy an edit keeps for a large, dense screen (a 4K, 5K or 6K monitor shown full screen). Each is
 * about 151 MB at 6144 × 4096, so the edit worker keeps fewer of them (workingCopyCache.ts WORKING_COPY_BYTES).
 */
export const MAX_WORKING_EDGE = 6144;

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
 * Fit has enough pixels on supported 4K, 5K and 6K displays. Larger demands remain bounded;
 * the full-resolution tile path supplies detail when zoomed. Unknown screen: WORKING_EDGE.
 */
export function workingEdgeFor(pixels: PixelSize | null | undefined, screen: PixelSize | null | undefined): number {
  const wanted = Math.min(MAX_WORKING_EDGE, Math.max(WORKING_EDGE, screenFitEdge(pixels, screen)));
  return okSize(pixels) ? Math.min(longEdge(pixels), wanted) : wanted;
}

/**
 * Minimum real pixels a half develop must supply. No shortfall is allowed against the display's
 * Fit demand (within the bounded working size). A source smaller than the screen stays its own size;
 * enlarging the source itself cannot recover detail. Unknown screens keep the existing minimum.
 */
export function halfMinEdgeFor(fullPixels: PixelSize | null | undefined, screen: PixelSize | null | undefined): number {
  const fit = Math.min(MAX_WORKING_EDGE, screenFitEdge(fullPixels, screen));
  const wanted = Math.max(HALF_MIN_EDGE, fit);
  return okSize(fullPixels) ? Math.min(longEdge(fullPixels), wanted) : wanted;
}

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
 * Develop a RAW for an edit (`forExport` false: half size only if it covers the display)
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
