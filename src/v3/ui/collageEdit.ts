/**
 * Share › Collage additions (owner-approved wireframes "Desktop · Share › Collage", "Phone · Collage", 30 Nov 2026), as
 * pure glue between the V3 Collage and the reviewed collage engine (collageCustom, collageTemplates, collageBackground,
 * collagePixels, pdfPhotobook). No DOM; unit-tested in collageEdit.test.ts.
 *
 * - ✎ Custom layout: the page's windows become free frames (move and resize with snapping, add, remove, save as your
 *   own layout); the page keeps its photos and their framing, and the same renderer draws it.
 * - Templates: Four seasons (one pick per season by capture date only, never guessed), Staggered four, Before and after.
 * - Background: a colour, a colour picked from the photos, or one of the photos blurred.
 * - Saving as a PDF photobook: 300 ppi with 3 mm bleed, and the frames that would be enlarged counted before saving.
 */
import { collagePage, type CollageDocument, type CollagePage } from '../../core/collage';
import { type CollageBackground } from '../../core/collageBackground';
import {
  addCustomFrame, applyCustomLayoutToPage, customLayoutFromPage, moveCustomFrame, removeCustomFrame, resizeCustomFrame,
  type ConversionNoteKey, type CustomLayout, type ResizeHandle, type SnapGuide,
} from '../../core/collageCustom';
import { framePixelReports, photobookTrimMm, type PhotobookPageSize } from '../../core/collagePixels';
import { COLLAGE_TEMPLATE_DEFINITIONS, fillTemplate, suggestSeasonPicks, type CollageTemplateId } from '../../core/collageTemplates';
import type { shareVideo } from '../../i18n/areas/v3/shareVideo';

type Word = keyof typeof shareVideo;

export type CollageOutputKind = 'jpeg' | 'pdf';
export type PdfSize = Extract<PhotobookPageSize, 'a4' | 'a3'>;
export const PDF_SIZES: readonly PdfSize[] = ['a4', 'a3'];
export const PDF_DPI = 300;
export const PDF_BLEED_MM = 3;

export const NOTE_WORDS: Record<ConversionNoteKey, Word> = {
  'collage.custom.rotationReset': 'collageRotationReset',
  'collage.custom.clipShapeDropped': 'collageClipDropped',
};

export const TEMPLATE_WORDS: Record<CollageTemplateId, { label: Word; tip: Word }> = {
  'four-seasons': { label: 'tplFourSeasons', tip: 'tplFourSeasonsTip' },
  'staggered-four': { label: 'tplStaggered', tip: 'tplStaggeredTip' },
  'before-after': { label: 'tplBeforeAfter', tip: 'tplBeforeAfterTip' },
};

/** Put a page back into the document in place of the active page. */
export function withActivePage(doc: CollageDocument, page: CollagePage): CollageDocument {
  return { ...doc, pages: doc.pages.map((p) => (p.id === doc.activePageId ? page : p)) };
}

/** The active page as free frames (for a page of this width ÷ height). */
export function pageLayout(doc: CollageDocument, aspect: number): { layout: CustomLayout; notes: ConversionNoteKey[] } {
  return customLayoutFromPage(collagePage(doc), aspect);
}

/** Switch the active page to a custom layout, keeping its photos and their framing. */
export function makeCustom(doc: CollageDocument, aspect: number): { doc: CollageDocument; notes: ConversionNoteKey[] } {
  const { layout, notes } = pageLayout(doc, aspect);
  return { doc: withActivePage(doc, applyCustomLayoutToPage(collagePage(doc), layout)), notes };
}

export function setLayout(doc: CollageDocument, layout: CustomLayout): CollageDocument {
  return withActivePage(doc, applyCustomLayoutToPage(collagePage(doc), layout));
}

/** Move a frame to (x, y) page percent, snapping to the page and the other frames. */
export function moveFrame(doc: CollageDocument, aspect: number, id: string, x: number, y: number): { doc: CollageDocument; guides: SnapGuide[] } {
  const result = moveCustomFrame(pageLayout(doc, aspect).layout, id, x, y);
  return { doc: setLayout(doc, result.layout), guides: result.guides };
}

/** Drag one edge or corner of a frame to a point (page percent), snapping as it goes. */
export function resizeFrame(doc: CollageDocument, aspect: number, id: string, handle: ResizeHandle, to: { x?: number; y?: number }): { doc: CollageDocument; guides: SnapGuide[] } {
  const result = resizeCustomFrame(pageLayout(doc, aspect).layout, id, handle, to);
  return { doc: setLayout(doc, result.layout), guides: result.guides };
}

/** A new empty frame in a free spot near the middle. */
export function addFrame(doc: CollageDocument, aspect: number): CollageDocument {
  const layout = pageLayout(doc, aspect).layout;
  const n = layout.frames.length;
  return setLayout(doc, addCustomFrame(layout, { x: 30 + (n % 4) * 4, y: 30 + (n % 4) * 4, w: 40, h: 40 }));
}

export function removeFrame(doc: CollageDocument, aspect: number, id: string): CollageDocument {
  return setLayout(doc, removeCustomFrame(pageLayout(doc, aspect).layout, id));
}

export interface DatedPhoto { id: string; takenAt?: number | null }

/** Fill a template from the picks: Four seasons by capture date only (undated picks are left for the person). */
export function applyTemplate(
  doc: CollageDocument, id: CollageTemplateId, picks: readonly DatedPhoto[], best: readonly string[],
): { doc: CollageDocument; missingSeasons: number; undated: number } {
  let filled;
  let missingSeasons = 0, undated = 0;
  if (id === 'four-seasons') {
    const suggestions = suggestSeasonPicks(picks.map((p) => ({ photoId: p.id, capturedAt: Number.isFinite(p.takenAt) && p.takenAt ? new Date(p.takenAt).toISOString() : null })));
    missingSeasons = suggestions.seasons.filter((s) => !s.photoId).length;
    undated = suggestions.undated.length;
    filled = fillTemplate(id, suggestions.seasons.map((s) => s.photoId));
  } else {
    filled = fillTemplate(id, best.slice(0, COLLAGE_TEMPLATE_DEFINITIONS[id].frames.length));
  }
  const page = applyCustomLayoutToPage(collagePage(doc), filled.layout);
  const style = filled.style;
  const colour = style.background.kind === 'blurred-photo' ? style.background.fallbackColour : style.background.colour;
  return { doc: withActivePage(doc, { ...page, gap: style.gap, background: colour, backgroundPhotoId: null }), missingSeasons, undated };
}

/** The page colour and background photo for a background choice (a blurred photo keeps its fallback colour under it). */
export function backgroundPatch(background: CollageBackground): Pick<CollagePage, 'background' | 'backgroundPhotoId'> {
  if (background.kind === 'blurred-photo') return { background: background.fallbackColour, backgroundPhotoId: background.photoId };
  return { background: background.colour, backgroundPhotoId: null };
}

/** How the page's frames fare printed at 300 ppi on this paper: how many would be enlarged, how many are not known yet. */
export function pdfCheck(page: Pick<CollagePage, 'slots' | 'gap'>, size: PdfSize, sizeOf: (photoId: string) => { width: number; height: number } | null): { low: number; unknown: number; filled: number } {
  const frames = page.slots.map((s) => ({ id: s.id, photoId: s.photoId, w: Math.max(1, s.width - page.gap), h: Math.max(1, s.height - page.gap), zoom: s.zoom }));
  const reports = framePixelReports(frames, photobookTrimMm(size), PDF_DPI, sizeOf);
  return {
    low: reports.filter((r) => r.upsized === true).length,
    unknown: reports.filter((r) => r.status === 'collage.pixels.sourceUnknown').length,
    filled: reports.filter((r) => r.photoId).length,
  };
}

/** A guide line for the editor: vertical (x) or horizontal (y), in page percent. */
export function guideStyle(guide: SnapGuide): { left?: string; top?: string; width?: string; height?: string } {
  return guide.axis === 'x' ? { left: `${guide.at}%`, top: '0', width: '0', height: '100%' } : { top: `${guide.at}%`, left: '0', height: '0', width: '100%' };
}
