/**
 * Formats: the same photo framed for each place it is going (as shot, 4:5 posts, square, 9:16 stories, 16:9 screens,
 * 3:2 and A-series prints), shown side by side. Each format's crop is the largest of that shape that fits, centred on
 * a focal point: the person's own choice for that format, else the subject's centre, else the middle. The crop never
 * goes outside the photo and never upsizes. Pure.
 */
import type { Box } from './types';

export type FormatId = 'shot' | '4:5' | '1:1' | '9:16' | '16:9' | '3:2' | '7x5' | '10x8' | 'a4' | 'a3';

/** A print size: long and short side in inches. Prints follow the photo's own orientation. */
export interface Paper { long: number; short: number }
export interface Format { id: FormatId; label: string; use: string; ratio: number | null; paper?: Paper }

const MM = 1 / 25.4;

/** Ratio is width / height for a landscape-or-square shape; portrait shapes are below 1. null = as shot. */
export const FORMATS: readonly Format[] = [
  { id: 'shot', label: 'As shot', use: 'Full frame', ratio: null },
  { id: '4:5', label: '4:5', use: 'Portrait posts', ratio: 4 / 5 },
  { id: '1:1', label: 'Square', use: 'Square posts', ratio: 1 },
  { id: '9:16', label: '9:16', use: 'Stories and reels', ratio: 9 / 16 },
  { id: '16:9', label: '16:9', use: 'Screens and video', ratio: 16 / 9 },
  { id: '3:2', label: '6×4 in', use: 'Print', ratio: 3 / 2, paper: { long: 6, short: 4 } },
  { id: '7x5', label: '7×5 in', use: 'Print', ratio: 7 / 5, paper: { long: 7, short: 5 } },
  { id: '10x8', label: '10×8 in', use: 'Print', ratio: 10 / 8, paper: { long: 10, short: 8 } },
  { id: 'a4', label: 'A4', use: 'Print', ratio: 297 / 210, paper: { long: 297 * MM, short: 210 * MM } },
  { id: 'a3', label: 'A3', use: 'Print', ratio: 420 / 297, paper: { long: 420 * MM, short: 297 * MM } },
];

/** A person's own framing for one format: where it is centred, how far it is zoomed in, and how many side-by-side
 * panels it is split into (a carousel: each panel is one post of the format's shape). */
export interface Framing { x?: number; y?: number; zoom?: number; panels?: number }
export const MAX_ZOOM = 4, MAX_PANELS = 5;

export const DEFAULT_FORMATS: readonly FormatId[] = ['shot', '4:5', '1:1', '9:16'];

/**
 * The crop (fractions of the upright photo) for a format. For print shapes (3:2, A4) the orientation follows the
 * photo's own. `focus` is the point to keep central, as fractions.
 */
export function formatCrop(format: Format, photoWidth: number, photoHeight: number, focus: { x: number; y: number } | null, shape: { zoom?: number; panels?: number } = {}): Box {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, shape.zoom ?? 1));
  const panels = format.ratio === null ? 1 : Math.min(MAX_PANELS, Math.max(1, Math.round(shape.panels ?? 1)));
  if (format.ratio === null && zoom === 1) return { x: 0, y: 0, w: 1, h: 1 };
  const photoRatio = photoWidth / photoHeight;
  let ratio = format.ratio ?? photoRatio;
  if (format.paper && photoRatio < 1) ratio = 1 / ratio;
  ratio *= panels;
  // Largest crop of this ratio inside the photo, in pixels, then zoomed in.
  let w = photoWidth, h = photoWidth / ratio;
  if (h > photoHeight) { h = photoHeight; w = photoHeight * ratio; }
  w /= zoom; h /= zoom;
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

/** A split crop's panels, left to right, each of the format's own shape. */
export function splitPanels(crop: Box, panels: number): Box[] {
  const n = Math.max(1, Math.round(panels));
  return Array.from({ length: n }, (_, i) => ({ x: crop.x + (crop.w * i) / n, y: crop.y, w: crop.w / n, h: crop.h }));
}

/**
 * How finely a print format's export prints: pixels per inch at the paper's size, from the crop's real pixels. Never
 * upsized to reach a number; the file is tagged with this ppi so it prints at exactly the paper size.
 */
export function printPpi(format: Format, pixels: { width: number; height: number }): number | null {
  if (!format.paper) return null;
  // Rounded up, so the print is never larger than the paper.
  return Math.ceil(Math.max(pixels.width, pixels.height) / format.paper.long);
}

/** Plain words for a print's ppi. 240 and up is sharp held close; 150 and up is fine at arm's length. */
export function printWords(ppi: number): { ok: boolean; text: string } {
  if (ppi >= 240) return { ok: true, text: 'sharp' };
  if (ppi >= 150) return { ok: true, text: 'fine at arm\'s length' };
  return { ok: false, text: 'too few pixels for this size' };
}
