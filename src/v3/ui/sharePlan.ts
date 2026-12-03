/**
 * Share (package P7): everything the Share place works out about one photo before anything is drawn, as pure maths so
 * the preview and the saved file use the very same numbers (preview = export). No DOM. Unit-tested in sharePlan.test.ts.
 *
 * - the photo's base frame (Edit's Frame tab) on its developed picture, in fractions and whole pixels;
 * - the subject inside that base frame (only a medium or high confidence one: unsure = the middle, said plainly);
 * - each shape's layout: where it sits in the base frame, the file's size, and, with a border, the smaller photo area
 *   inside it (the border SHRINKS the photo, never covers it, and nothing is ever made larger than the photo gives);
 * - the facts an overlay row may use, from the photo's own metadata only (a missing one is left out, never guessed);
 * - which files the engine's export job makes and which the Share renderer makes.
 */
import { planBorder, type BorderPlan } from '../../core/borderLayout';
import { drawnRows, type OverlayFacts } from '../../core/overlayRows';
import { nameWordOptions } from '../../v2/ui/utils/nameRules';
import { finishOf, hasOverlay, photoShare, shareOutputs, type PhotoShare, type ShareDoc, type ShareFinish, type ShareOutput } from '../../core/shareDoc';
import { planShape, type ShapePlan, type ShareShape } from '../../core/shareShapes';
import { basePixels, baseRect, cleanBaseFrame, subjectInBase, type FrameBox, type FrameRect, type ShapeOverride } from '../../core/v3Framing';
import type { V3Photo } from '../contract';
import { refinedSubject } from '../engine/formats';

export const WHOLE: FrameRect = { x0: 0, y0: 0, x1: 1, y1: 1 };

/** A photo's base frame: where it sits on the upright developed picture, and its own size in pixels. */
export interface PhotoBase {
  /** The developed picture's size (full size), or null before the photo is edited. */
  picture: { width: number; height: number } | null;
  rect: FrameRect;
  width: number;
  height: number;
  /** Turned or straightened: the Share renderer cannot cut it from the untouched develop yet. */
  turned: boolean;
  subject: FrameBox | null;
}

/** The base frame of a photo. Before the photo is developed, `fallback` (a preview's size) stands in for its size. */
export function photoBase(photo: Pick<V3Photo, 'edit'> & Partial<Pick<V3Photo, 'found'>>, fallback?: { width: number; height: number } | null): PhotoBase {
  const picture = photo.edit.pixels && photo.edit.pixels.width > 0 && photo.edit.pixels.height > 0 ? { ...photo.edit.pixels } : null;
  const size = picture ?? (fallback && fallback.width > 0 && fallback.height > 0 ? fallback : { width: 3000, height: 2000 });
  const framing = photo.edit.framing ? cleanBaseFrame(photo.edit.framing) : null;
  const rect = framing ? baseRect(size.width, size.height, framing) : WHOLE;
  const px = framing ? basePixels(size.width, size.height, framing) : { width: size.width, height: size.height };
  // Framed round the refined subject (the subject outline's extent when it drew one), never a low-confidence guess.
  const refined = refinedSubject(photo);
  const subject = refined ? subjectInBase(refined, rect) : null;
  return { picture, rect, width: Math.max(1, Math.round(px.width)), height: Math.max(1, Math.round(px.height)), turned: !!framing && (framing.turns !== 0 || framing.straighten !== 0), subject };
}

/** One shape laid out for drawing and saving. */
export interface ShapeLayout {
  shape: ShareShape;
  plan: ShapePlan;
  /** The file's size: the shape's own pixels, or smaller in proportion when a border asks for more than the photo has. */
  output: { width: number; height: number };
  /** The part of the base frame the photo shows (fractions of the base frame). */
  photoFrac: FrameRect;
  /** Where the photo is drawn in the output (whole pixels). */
  photoBox: { x: number; y: number; width: number; height: number };
  border: BorderPlan | null;
}

/** Lay out one shape: its framing in the base frame and, with a border, the photo framed again for the inner area. */
export function layoutShape(shape: ShareShape, base: PhotoBase, override: ShapeOverride | null | undefined, finish: ShareFinish): ShapeLayout | null {
  const plan = planShape(shape, base.width, base.height, base.subject, override ?? null);
  if (!plan) return null;
  const spec = finish.border;
  if (spec.kind === 'none' || spec.width <= 0) {
    return { shape, plan, output: { ...plan.output }, photoFrac: plan.frac, photoBox: { x: 0, y: 0, ...plan.output }, border: null };
  }
  const asked = planBorder({ shapeWidth: plan.output.width, shapeHeight: plan.output.height, spec });
  if (!asked) return { shape, plan, output: { ...plan.output }, photoFrac: plan.frac, photoBox: { x: 0, y: 0, ...plan.output }, border: null };
  // The photo is framed again at the inner area's shape (round the same centre when the person moved the shape).
  const inner = planShape({ id: shape.id, preset: 'custom', aspect: asked.photoAspect }, base.width, base.height, base.subject, override ?? null);
  if (!inner) return null;
  const border = planBorder({ shapeWidth: plan.output.width, shapeHeight: plan.output.height, spec, source: inner.output });
  if (!border) return null;
  return { shape, plan, output: { ...border.output }, photoFrac: inner.frac, photoBox: { ...border.photo }, border };
}

/** Every shape of a photo, laid out (shapes that cannot be laid out are left out). */
export function layoutPhoto(share: PhotoShare, base: PhotoBase): ShapeLayout[] {
  const out: ShapeLayout[] = [];
  for (const shape of share.shapes) {
    const layout = layoutShape(shape, base, share.overrides[shape.id], finishOf(share, shape.id));
    if (layout) out.push(layout);
  }
  return out;
}

/** The part of a source picture to draw: `frac` of the base frame, where the source shows `sourceRect` of the upright picture. */
export function sourceCut(sourceWidth: number, sourceHeight: number, sourceRect: FrameRect, base: FrameRect, frac: FrameRect): { x: number; y: number; width: number; height: number } {
  const bw = base.x1 - base.x0, bh = base.y1 - base.y0;
  const sw = sourceRect.x1 - sourceRect.x0, sh = sourceRect.y1 - sourceRect.y0;
  const ux0 = base.x0 + frac.x0 * bw, uy0 = base.y0 + frac.y0 * bh, ux1 = base.x0 + frac.x1 * bw, uy1 = base.y0 + frac.y1 * bh;
  const x0 = ((ux0 - sourceRect.x0) / sw) * sourceWidth, y0 = ((uy0 - sourceRect.y0) / sh) * sourceHeight;
  const x1 = ((ux1 - sourceRect.x0) / sw) * sourceWidth, y1 = ((uy1 - sourceRect.y0) / sh) * sourceHeight;
  const x = Math.max(0, Math.min(sourceWidth - 1, x0)), y = Math.max(0, Math.min(sourceHeight - 1, y0));
  return { x, y, width: Math.max(1, Math.min(sourceWidth - x, x1 - x0)), height: Math.max(1, Math.min(sourceHeight - y, y1 - y0)) };
}

/**
 * The facts an overlay row may use, from the photo's own metadata. Nothing is guessed: no title is recorded yet; the
 * place is the caller's (src/v3/ui/placeWords.ts sharePlace: the person's own words, else "Near …" from its GPS).
 */
export function photoFacts(photo: Pick<V3Photo, 'name' | 'exif' | 'rating'>, place?: string): OverlayFacts {
  const e = photo.exif;
  const facts: OverlayFacts = { filename: photo.name };
  if (e.make) facts.make = e.make;
  if (e.model) facts.model = e.model;
  if (e.lens) facts.lens = e.lens;
  if (Number.isFinite(e.exposureTime)) facts.exposureTime = e.exposureTime;
  if (Number.isFinite(e.fNumber)) facts.fNumber = e.fNumber;
  if (Number.isFinite(e.iso)) facts.iso = e.iso;
  if (Number.isFinite(e.focalLength)) facts.focalLength = e.focalLength;
  if (Number.isFinite(e.takenAt)) facts.takenAt = e.takenAt;
  if (photo.rating > 0) facts.rating = photo.rating;
  if (place?.trim()) facts.place = place.trim();
  return facts;
}

/** The one file the engine's export job makes for a photo: Your frame, clean, unmoved and with no border (full size, JPEG or 16-bit TIFF). */
export function isEngineFile(shape: ShareShape, share: PhotoShare, overlay: boolean): boolean {
  if (shape.id !== 'frame' || shape.preset !== 'frame' || overlay) return false;
  const finish = finishOf(share, shape.id);
  return !share.overrides[shape.id] && (finish.border.kind === 'none' || finish.border.width <= 0);
}

/** Does a shape have anything to draw on its "With overlay" version for this photo (rows whose facts it records, or a mark)? */
export function overlayDrawn(finish: ShareFinish, facts: OverlayFacts): boolean {
  if (!hasOverlay(finish)) return false;
  const mark = finish.watermark;
  const markOn = mark.kind === 'kite' || (mark.kind === 'signature' && mark.text.trim() !== '') || (mark.kind === 'image' && !!mark.imageData);
  return markOn || drawnRows(finish.overlay, facts, nameWordOptions()).length > 0;
}

/**
 * Every file a save makes for these photos: shareOutputs, less any "With overlay" copy that would draw nothing on that
 * photo (its rows ask for facts the photo does not record and there is no mark), which would only repeat the clean file.
 */
export function photoOutputs<P extends Pick<V3Photo, 'id' | 'name' | 'exif' | 'rating'>>(
  doc: ShareDoc, photos: readonly P[], both: boolean,
  placeOf: (photo: P, own: string | undefined) => string | undefined = (_p, own) => own,
): ShareOutput[] {
  const facts = new Map(photos.map((p) => [p.id, photoFacts(p, placeOf(p, photoShare(doc, p.id).place))]));
  const outputs = shareOutputs(doc, photos.map((p) => p.id), both);
  const kept: ShareOutput[] = [];
  for (const out of outputs) {
    if (out.overlay && !overlayDrawn(finishOf(photoShare(doc, out.photoId), out.shape.id), facts.get(out.photoId) ?? {})) {
      // The clean file is already in the list when both versions are saved; a shape showing an empty overlay is saved clean.
      if (!outputs.some((o) => o !== out && o.photoId === out.photoId && o.shape.id === out.shape.id && !o.overlay)) kept.push({ ...out, overlay: false });
      continue;
    }
    kept.push(out);
  }
  return kept;
}

/** Upright picture pixels of a base frame for the full-size develop (only when not turned or straightened). */
export function basePixelRect(base: PhotoBase): { x: number; y: number; width: number; height: number } | null {
  if (!base.picture || base.turned) return null;
  const { width, height } = base.picture;
  const x = Math.round(base.rect.x0 * width), y = Math.round(base.rect.y0 * height);
  return { x, y, width: Math.max(1, Math.min(width - x, Math.round((base.rect.x1 - base.rect.x0) * width))), height: Math.max(1, Math.min(height - y, Math.round((base.rect.y1 - base.rect.y0) * height))) };
}

/** A canvas view's zoom after a wheel or pinch step, kept between a quarter and four times. */
export const clampViewZoom = (zoom: number) => Math.min(4, Math.max(0.25, Number.isFinite(zoom) ? zoom : 1));

/**
 * Lay out shapes in rows for the canvas at a target row height, wrapping at `width`: x, y, w, h per shape in canvas
 * pixels. Every shape keeps its true aspect.
 */
export function canvasRows(aspects: readonly number[], width: number, rowHeight: number, gap = 24): { x: number; y: number; w: number; h: number }[] {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  let x = 0, y = 0;
  for (const aspect of aspects) {
    const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
    // Tall shapes are given a little more height so they are not tiny beside wide ones.
    const h = a < 1 ? rowHeight * 1.12 : rowHeight;
    const w = Math.round(h * a);
    if (x > 0 && x + w > width) { x = 0; y += rowHeight * 1.12 + gap + 56; }
    out.push({ x, y, w, h: Math.round(h) });
    x += w + gap;
  }
  return out;
}
