import { printSlotResolution } from './collagePrint';
import type { CustomFrame } from './collageCustom';

/**
 * Physical page sizes for collage print and the PDF photobook, and the pixel-sufficiency check: for every frame at the
 * chosen page size and resolution, the effective pixels per inch the photo really has and whether it would have to be
 * upsized. Kestrel never upsizes silently: a short frame is returned with a warning key for the UI to show.
 */

export type PhotobookPageSize = 'a4' | 'a3' | '20x20cm' | '30x30cm' | '8x10in';
/** Portrait sizes in millimetres (width × height). Landscape swaps them. */
export const PHOTOBOOK_PAGE_SIZES: Record<PhotobookPageSize, { widthMm: number; heightMm: number; labelKey: string }> = {
  a4: { widthMm: 210, heightMm: 297, labelKey: 'collage.pageSize.a4' },
  a3: { widthMm: 297, heightMm: 420, labelKey: 'collage.pageSize.a3' },
  '20x20cm': { widthMm: 200, heightMm: 200, labelKey: 'collage.pageSize.20x20cm' },
  '30x30cm': { widthMm: 300, heightMm: 300, labelKey: 'collage.pageSize.30x30cm' },
  '8x10in': { widthMm: 203.2, heightMm: 254, labelKey: 'collage.pageSize.8x10in' },
};
export type PageOrientation = 'portrait' | 'landscape';
export const DEFAULT_PHOTOBOOK_DPI = 300;

export function isPhotobookPageSize(value: unknown): value is PhotobookPageSize {
  return typeof value === 'string' && Object.hasOwn(PHOTOBOOK_PAGE_SIZES, value);
}

/** Trimmed page size in millimetres for a size and orientation. */
export function photobookTrimMm(size: PhotobookPageSize, orientation: PageOrientation = 'portrait'): { width: number; height: number } {
  const s = PHOTOBOOK_PAGE_SIZES[size];
  const short = Math.min(s.widthMm, s.heightMm), long = Math.max(s.widthMm, s.heightMm);
  return orientation === 'landscape' ? { width: long, height: short } : { width: short, height: long };
}

export type PixelStatusKey = 'collage.pixels.ok' | 'collage.pixels.upsized' | 'collage.pixels.sourceUnknown' | 'collage.pixels.empty';
export interface FramePixelReport {
  frameId: string;
  photoId: string | null;
  /** The frame's printed size in millimetres and the pixels it needs at the chosen resolution. */
  frameMm: { width: number; height: number };
  neededPx: { width: number; height: number };
  /** The photo's own pixels, or null when unknown. */
  sourcePx: { width: number; height: number } | null;
  /** Genuine pixels per inch after cover-cropping and zoom; null when the photo or its size is unknown. */
  effectivePpi: number | null;
  /** True when the photo has fewer pixels than the frame needs at `dpi`, so printing would upsize it. Null when unknown. */
  upsized: boolean | null;
  /** How much it would be enlarged (1.25 = 125%), or null when not upsized or unknown. */
  upsizeFactor: number | null;
  status: PixelStatusKey;
}

/**
 * Check each frame. `sizeOf` returns a photo's pixel size after its own crop, or null when it is not known yet (that
 * frame is reported as unknown, never as fine).
 */
export function framePixelReports(
  frames: readonly Pick<CustomFrame, 'id' | 'photoId' | 'w' | 'h' | 'zoom'>[],
  trimMm: { width: number; height: number },
  dpi: number,
  sizeOf: (photoId: string) => { width: number; height: number } | null,
): FramePixelReport[] {
  if (!Number.isFinite(dpi) || dpi <= 0) throw new RangeError('collage.pixels.badDpi');
  return frames.map((frame) => {
    const frameMm = { width: trimMm.width * frame.w / 100, height: trimMm.height * frame.h / 100 };
    const neededPx = { width: Math.ceil(frameMm.width / 25.4 * dpi), height: Math.ceil(frameMm.height / 25.4 * dpi) };
    const base = { frameId: frame.id, photoId: frame.photoId, frameMm, neededPx };
    if (!frame.photoId) return { ...base, sourcePx: null, effectivePpi: null, upsized: null, upsizeFactor: null, status: 'collage.pixels.empty' };
    const size = sizeOf(frame.photoId);
    if (!size || !(size.width > 0) || !(size.height > 0)) {
      return { ...base, sourcePx: null, effectivePpi: null, upsized: null, upsizeFactor: null, status: 'collage.pixels.sourceUnknown' };
    }
    const zoom = Math.max(1, Number.isFinite(frame.zoom) ? frame.zoom! : 1);
    const ppi = printSlotResolution(size, frameMm) / zoom;
    // A hair of tolerance so a photo cut exactly to size is not flagged by floating-point rounding.
    const upsized = ppi < dpi * 0.999;
    return {
      ...base, sourcePx: { width: size.width, height: size.height }, effectivePpi: Math.floor(ppi * 10) / 10,
      upsized, upsizeFactor: upsized ? Math.round(dpi / ppi * 100) / 100 : null,
      status: upsized ? 'collage.pixels.upsized' : 'collage.pixels.ok',
    };
  });
}
