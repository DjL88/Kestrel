/**
 * Formats: the same photo framed for each place it is going (as shot, 4:5 posts, square, 9:16 stories, 16:9 screens,
 * 3:2 and A-series prints), shown side by side. Each format's crop is the largest of that shape that fits, centred on
 * a focal point: the person's own choice for that format, else the subject's centre, else the middle. The crop never
 * goes outside the photo and never upsizes. Pure.
 */
import type { Box } from './types';

export type FormatId = 'shot' | '4:5' | '1:1' | '9:16' | '16:9' | '3:2' | 'a4';

export interface Format { id: FormatId; label: string; use: string; ratio: number | null }

/** Ratio is width / height for a landscape-or-square shape; portrait shapes are below 1. null = as shot. */
export const FORMATS: readonly Format[] = [
  { id: 'shot', label: 'As shot', use: 'Full frame', ratio: null },
  { id: '4:5', label: '4:5', use: 'Portrait posts', ratio: 4 / 5 },
  { id: '1:1', label: 'Square', use: 'Square posts', ratio: 1 },
  { id: '9:16', label: '9:16', use: 'Stories and reels', ratio: 9 / 16 },
  { id: '16:9', label: '16:9', use: 'Screens and video', ratio: 16 / 9 },
  { id: '3:2', label: '3:2', use: 'Prints 6×4, 12×8', ratio: 3 / 2 },
  { id: 'a4', label: 'A4', use: 'A-series prints', ratio: 297 / 210 },
];

export const DEFAULT_FORMATS: readonly FormatId[] = ['shot', '4:5', '1:1', '9:16'];

/**
 * The crop (fractions of the upright photo) for a format. For print shapes (3:2, A4) the orientation follows the
 * photo's own. `focus` is the point to keep central, as fractions.
 */
export function formatCrop(format: Format, photoWidth: number, photoHeight: number, focus: { x: number; y: number } | null): Box {
  if (format.ratio === null) return { x: 0, y: 0, w: 1, h: 1 };
  const photoRatio = photoWidth / photoHeight;
  let ratio = format.ratio;
  if ((format.id === '3:2' || format.id === 'a4') && photoRatio < 1) ratio = 1 / ratio;
  // Largest crop of this ratio inside the photo, in pixels.
  let w = photoWidth, h = photoWidth / ratio;
  if (h > photoHeight) { h = photoHeight; w = photoHeight * ratio; }
  const fx = (focus?.x ?? 0.5) * photoWidth, fy = (focus?.y ?? 0.5) * photoHeight;
  const x = Math.min(photoWidth - w, Math.max(0, fx - w / 2));
  const y = Math.min(photoHeight - h, Math.max(0, fy - h / 2));
  return { x: x / photoWidth, y: y / photoHeight, w: w / photoWidth, h: h / photoHeight };
}

/** Pixel size of a format's export at full resolution. */
export function formatPixels(crop: Box, photoWidth: number, photoHeight: number): { width: number; height: number } {
  return { width: Math.round(crop.w * photoWidth), height: Math.round(crop.h * photoHeight) };
}

/** True when the subject box is fully inside the crop (so the format does not cut the subject). */
export function keepsSubject(crop: Box, subject: Box | null): boolean | null {
  if (!subject) return null;
  const e = 0.002;
  return subject.x >= crop.x - e && subject.y >= crop.y - e && subject.x + subject.w <= crop.x + crop.w + e && subject.y + subject.h <= crop.y + crop.h + e;
}
