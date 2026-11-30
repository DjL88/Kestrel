/**
 * InFlight V3 "Places", Share › Collage (owner decisions, wireframe comments 30 Nov 2026). The collage itself is V2's
 * collage engine (src/core/collage.ts for the document and layouts, collagePageRender.ts for drawing, the same for the
 * preview and the saved page); this module only adds what Share's Collage needs on top:
 *
 *  - layouts offered by how many photos there are;
 *  - the page sizes Share offers (Instagram 4:5, Square, Print A4) mapped onto V2's formats;
 *  - pixel sufficiency in words: how many times the pixels a window needs each photo has (never upsized silently);
 *  - "Fill from my best (one per part of the day)": the best photo of each part of the day, in time order.
 *
 * Pure: no DOM. Unit-tested in shareCollage.test.ts.
 */
import { COLLAGE_FORMATS, COLLAGE_TEMPLATES, collageShapes, type CollageFormat, type CollageTemplate } from './collage';
import { collageSocialSize } from './collageOutput';
import { planCollagePrint } from './collagePrint';

export type SharePage = 'ig45' | 'square' | 'a4';
export const SHARE_PAGES: readonly SharePage[] = ['ig45', 'square', 'a4'];
export const PAGE_FORMAT: Readonly<Record<SharePage, CollageFormat>> = { ig45: 'portrait', square: 'square', a4: 'a4-portrait' };

/** The page's pixel size as saved: social pages at twice V2's size (2160 × 2700), print at 300 ppi. */
export function pagePixels(page: SharePage): { width: number; height: number } {
  const format = PAGE_FORMAT[page];
  if (COLLAGE_FORMATS[format].unit === 'px') return collageSocialSize(format, { kind: 'x2' });
  const plan = planCollagePrint(format, 300, 0);
  return plan ? { ...plan.targetPixels } : { width: 2480, height: 3508 };
}

/** Layouts that hold exactly `count` photos (all layouts when none does), fewest windows first. */
export function layoutsFor(count: number): CollageTemplate[] {
  const all = COLLAGE_TEMPLATES.map((t) => t.id);
  const exact = all.filter((id) => collageShapes(id).length === count);
  if (exact.length) return exact;
  return [...all].sort((a, b) => Math.abs(collageShapes(a).length - count) - Math.abs(collageShapes(b).length - count));
}

/**
 * How many times the pixels a window needs the photo has: its framed pixels over the window's pixels at the zoom,
 * after covering the window. 1 or more is never enlarged; below 1 the photo would be enlarged, and the UI says so.
 */
export function sufficiency(source: { width: number; height: number }, window: { width: number; height: number }, zoom = 1): number {
  if (![source.width, source.height, window.width, window.height].every((v) => Number.isFinite(v) && v > 0)) return 0;
  const scale = Math.max(window.width / source.width, window.height / source.height) * Math.min(8, Math.max(1, zoom));
  return Math.round((1 / scale) * 10) / 10;
}

export type Sufficiency = 'plenty' | 'enough' | 'enlarged';
export const sufficiencyWord = (times: number): Sufficiency => (times >= 1.4 ? 'plenty' : times >= 1 ? 'enough' : 'enlarged');

/** A window's pixels on a page of this size (V2's geometry: percentages of the page less the gap). */
export function windowPixels(slot: { width: number; height: number }, gap: number, page: { width: number; height: number }) {
  return { width: Math.max(1, Math.round((page.width * Math.max(1, slot.width - gap)) / 100)), height: Math.max(1, Math.round((page.height * Math.max(1, slot.height - gap)) / 100)) };
}

/** The photos a collage can fill from: what is known about each. */
export interface FillPhoto { id: string; scene: number; score: number; takenAt?: number; order: number }

/** One per part of the day (the best of each), in time order, at most `count`; then the next best to make up a short set. */
export function fillFromBest(photos: readonly FillPhoto[], count: number): string[] {
  const n = Math.max(0, Math.floor(count));
  const best = new Map<number, FillPhoto>();
  for (const photo of photos) {
    const now = best.get(photo.scene);
    if (!now || photo.score > now.score) best.set(photo.scene, photo);
  }
  const byScore = (a: FillPhoto, b: FillPhoto) => b.score - a.score || a.order - b.order;
  const time = (p: FillPhoto) => (Number.isFinite(p.takenAt) ? p.takenAt! : p.order);
  let chosen = [...best.values()].sort(byScore).slice(0, n);
  if (chosen.length < n) {
    const taken = new Set(chosen.map((p) => p.id));
    chosen = [...chosen, ...photos.filter((p) => !taken.has(p.id)).sort(byScore).slice(0, n - chosen.length)];
  }
  return chosen.sort((a, b) => time(a) - time(b) || a.order - b.order).map((p) => p.id);
}
