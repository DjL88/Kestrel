/**
 * Which RAW develop a V3 job opens, and what size it may say the original is. Pure (the develops are passed in), so it
 * is unit-tested under Node (rawSource.test.ts).
 *
 * - Edits (review previews) open the half-size develop (`developRaw16HalfInBrowser`): each 2 × 2 sensor block becomes one
 *   pixel, several times faster than the full develop. The edit worker shrinks every picture to a WORKING_EDGE working
 *   copy anyway, so on any sensor whose half develop is at least that long the preview is the same size as before. A
 *   half develop shorter than that (a small sensor) is developed again at full size, so a preview is never silently
 *   smaller than it was.
 * - Exports always open the full develop. An export is never made from the half develop.
 * - The size said to the person ("Width × height of the developed original") is only ever a size Kestrel has really
 *   developed at full size. The half develop's picture does not say whether it was halved (sensors it doesn't cover come
 *   back at full size), so after a half develop the size is the one remembered from a full develop of the same photo,
 *   or unknown (null). Never a doubled guess.
 */

/** Long edge of the edit worker's working copy (the review pictures and every re-render come from it). */
export const WORKING_EDGE = 2560;

export interface PixelSize { width: number; height: number }

/** Width and height from the head of a 16-bit picture in the decoder's layout (u32 width, u32 height, little-endian). */
export function rgb16Size(buffer: ArrayBuffer): PixelSize | null {
  if (buffer.byteLength < 8) return null;
  const view = new DataView(buffer);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  return width > 0 && height > 0 ? { width, height } : null;
}

export interface RawDevelops {
  full: () => Promise<ArrayBuffer>;
  half: () => Promise<ArrayBuffer>;
}

export interface OpenedRaw {
  buffer: ArrayBuffer;
  /** Which develop the buffer came from. */
  develop: 'full' | 'half';
  /** The developed original's full size when it is really known, otherwise null. */
  pixels: PixelSize | null;
}

/**
 * Develop a RAW for an edit (`forExport` false: half size, full again if that is shorter than the working copy) or an
 * export (`forExport` true: always full). `knownFull` is a full size remembered from an earlier full develop of this photo.
 */
export async function developRawFor(forExport: boolean, develops: RawDevelops, knownFull: PixelSize | null = null): Promise<OpenedRaw> {
  if (!forExport) {
    const buffer = await develops.half();
    const size = rgb16Size(buffer);
    if (size && Math.max(size.width, size.height) >= WORKING_EDGE) return { buffer, develop: 'half', pixels: knownFull };
    // Too small to fill the working copy (or unreadable here: the edit worker reports a bad picture plainly).
    if (!size) return { buffer, develop: 'half', pixels: knownFull };
  }
  const buffer = await develops.full();
  return { buffer, develop: 'full', pixels: rgb16Size(buffer) };
}
