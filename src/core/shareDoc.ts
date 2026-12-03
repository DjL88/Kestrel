/**
 * InFlight V3 "Places", Share: what the person set up on the Formats canvas, for every photo (owner decisions,
 * wireframe comments 30 Nov 2026). Pure: no DOM. Unit-tested in shareDoc.test.ts.
 *
 * Per photo: the shapes on its canvas, which are ticked (ticked shapes are the ones
 * saved), each shape's own reframing, and each shape's finish:
 *  - overlay: V2-style rows from the photo's own metadata (overlayRows.ts), each with its own font, size, weight and
 *    colour, an optional box behind the text, snapped as one block to 9 points or dragged freely; OFF until turned on;
 *  - watermark: from the library (the InFlight kite, the person's own PNG or SVG, a signature in a chosen font); size,
 *    opacity, light / dark / auto ink, 9-point snap or free;
 *  - border: none / warm white / black / colour from the photo / any colour, width, deeper bottom; it SHRINKS the photo
 *    (borderLayout.ts), never covers it.
 * A shape has two versions: Clean (the photo and its border) and With overlay (plus overlay rows and watermark).
 *
 * "Apply to: Selected shapes | All shapes | All N photos" changes the finish of those targets in one go, and the
 * caller keeps the whole document per Undo step, so each change (even across every photo) is ONE Undo step.
 * Photos the person has not opened yet follow the `template`, so "All N photos" also reaches them.
 */
import { cleanBorder, type BorderSpec } from './borderLayout';
import { DEFAULT_ROWS_BLOCK, NINE_POINTS, OVERLAY_FONTS, readRowsBlock, type NinePoint, type OverlayFontId, type OverlayRowsBlock } from './overlayRows';
import { DEFAULT_SHAPES, MAX_RATIO, MIN_RATIO, newShapeId, presetById, type ShareShape, type SharePresetId } from './shareShapes';
import type { ShapeOverride } from './v3Framing';

export type WatermarkKind = 'none' | 'kite' | 'image' | 'signature';

/** Light or dark ink for the kite and a signature; 'auto' picks by the photo behind it (V2's watermark contrast). */
export type MarkTone = 'light' | 'dark' | 'auto';

export interface ShareWatermark {
  kind: WatermarkKind;
  /** The signature's font (V2's bundled fonts). */
  font?: OverlayFontId;
  tone?: MarkTone;
  /** Dragged off the nine points: the mark's centre as fractions of the photo. */
  free?: { x: number; y: number } | null;
  /** Which library item this came from (shareState's watermark library), for the picker's tick. */
  libraryId?: string;
  /** The signature line, for 'signature'. */
  text: string;
  /** A smaller second line under the signature (a website, a handle), for 'signature'. */
  text2?: string;
  /** Repeated across the whole photo in staggered rows (V2's tiled watermark), instead of one mark at its place. */
  tile?: boolean;
  /** The person's own PNG or SVG as a data URL, kept in memory only (never uploaded). */
  imageData?: string;
  /** Width of the mark as a share of the shape's long side, 0.02..0.3. */
  size: number;
  /** 0.1..1. */
  opacity: number;
  at: NinePoint;
}

export interface ShareFinish {
  overlay: OverlayRowsBlock;
  watermark: ShareWatermark;
  border: BorderSpec;
}

export type ShareVersion = 'clean' | 'overlay';

export const MAX_SHARE_SHAPES = 80;

export interface PhotoShare {
  shapes: ShareShape[];
  /** Ticked shapes: saved, and the "Selected shapes" for Apply to. */
  selected: string[];
  overrides: Record<string, ShapeOverride>;
  finish: Record<string, ShareFinish>;
  /** Which version each shape shows on the canvas. */
  version: Record<string, ShareVersion>;
  /**
   * The person's own words for this photo's {Place} overlay field. Absent: the place worked out from its GPS position
   * ("Near Rhayader, Powys") is used. The person's words always win.
   */
  place?: string;
}

export interface ShareDoc {
  /** Photos not opened yet in Share look like this. */
  template: PhotoShare;
  photos: Record<string, PhotoShare>;
  /**
   * Basic plan (credits.ts `markLockedFor`): every shape's watermark is the InFlight kite and cannot be removed or
   * replaced; its size, opacity, ink and place still change, and text overlays are untouched. Set by the screen on the
   * document it reads, never kept in the Undo history, so moving to Pro unlocks at once.
   */
  markLocked?: boolean;
}

export const DEFAULT_WATERMARK: ShareWatermark = { kind: 'none', text: '', size: 0.06, opacity: 0.8, at: 'bottom-right' };
export const DEFAULT_FINISH: ShareFinish = {
  overlay: DEFAULT_ROWS_BLOCK,
  watermark: DEFAULT_WATERMARK,
  border: { kind: 'none', width: 0 },
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function cleanWatermark(value: Partial<ShareWatermark> | null | undefined): ShareWatermark {
  const kinds: WatermarkKind[] = ['none', 'kite', 'image', 'signature'];
  const kind = value && kinds.includes(value.kind as WatermarkKind) ? (value.kind as WatermarkKind) : 'none';
  const imageData = typeof value?.imageData === 'string' && /^data:image\/(png|svg\+xml|jpeg|webp);/.test(value.imageData) ? value.imageData : undefined;
  return {
    kind: kind === 'image' && !imageData ? 'none' : kind,
    text: typeof value?.text === 'string' ? value.text.slice(0, 80) : '',
    ...(typeof value?.text2 === 'string' && value.text2.trim() ? { text2: value.text2.slice(0, 80) } : {}),
    ...(value?.tile === true ? { tile: true } : {}),
    ...(imageData ? { imageData } : {}),
    size: finite(value?.size) ? clamp(value.size, 0.02, 0.3) : DEFAULT_WATERMARK.size,
    opacity: finite(value?.opacity) ? clamp(value.opacity, 0.1, 1) : DEFAULT_WATERMARK.opacity,
    at: NINE_POINTS.includes(value?.at as NinePoint) ? (value!.at as NinePoint) : DEFAULT_WATERMARK.at,
    ...(OVERLAY_FONTS.includes(value?.font as OverlayFontId) ? { font: value!.font } : {}),
    ...(value?.tone === 'light' || value?.tone === 'dark' || value?.tone === 'auto' ? { tone: value.tone } : {}),
    ...(value?.free && finite(value.free.x) && finite(value.free.y) ? { free: { x: clamp(value.free.x, 0, 1), y: clamp(value.free.y, 0, 1) } } : {}),
    ...(typeof value?.libraryId === 'string' && value.libraryId ? { libraryId: value.libraryId.slice(0, 80) } : {}),
  };
}

export function cleanFinish(value: Partial<ShareFinish> | null | undefined): ShareFinish {
  return {
    overlay: readRowsBlock(value?.overlay ?? DEFAULT_FINISH.overlay),
    watermark: cleanWatermark(value?.watermark),
    border: cleanBorder(value?.border),
  };
}

const hasText = (block: OverlayRowsBlock): boolean =>
  block.on !== false && block.rows.some((row) => row.shown && row.text.trim() !== '');

const hasWatermark = (mark: ShareWatermark): boolean =>
  mark.kind === 'kite' || (mark.kind === 'signature' && mark.text.trim() !== '') || (mark.kind === 'image' && !!mark.imageData);

/** Is there anything to draw on the "With overlay" version? */
export function hasOverlay(finish: ShareFinish): boolean {
  return hasWatermark(finish.watermark) || hasText(finish.overlay);
}

const copyPhoto = (p: PhotoShare): PhotoShare => ({
  shapes: p.shapes.map((s) => ({ ...s })),
  selected: [...p.selected],
  overrides: Object.fromEntries(Object.entries(p.overrides).map(([k, v]) => [k, { ...v }])),
  finish: Object.fromEntries(Object.entries(p.finish).map(([k, v]) => [k, cleanFinish(v)])),
  version: { ...p.version },
  ...(typeof p.place === 'string' ? { place: p.place } : {}),
});

export function newShareDoc(): ShareDoc {
  const shapes = DEFAULT_SHAPES.map((s) => ({ ...s }));
  return { template: { shapes, selected: shapes.map((s) => s.id), overrides: {}, finish: {}, version: {} }, photos: {} };
}

/** The kite in place of whatever mark was chosen, keeping its size, opacity, ink and place. */
export function lockedWatermark(mark: ShareWatermark): ShareWatermark {
  const m = cleanWatermark(mark);
  return {
    kind: 'kite', text: '', size: m.size, opacity: m.opacity, at: m.at,
    ...(m.tone ? { tone: m.tone } : {}),
    ...(m.free ? { free: m.free } : {}),
  };
}

/** One photo's Share set-up (the template until it is changed). With `markLocked`, every shape carries the kite. */
export function photoShare(doc: ShareDoc, photoId: string): PhotoShare {
  const p = copyPhoto(doc.photos[photoId] ?? doc.template);
  if (!doc.markLocked) return p;
  for (const shape of p.shapes) {
    const f = cleanFinish(p.finish[shape.id] ?? DEFAULT_FINISH);
    p.finish[shape.id] = { ...f, watermark: lockedWatermark(f.watermark) };
  }
  return p;
}

/** The document as a plan sees it: Basic's is locked to the kite (see `markLocked`). The same object when nothing changes. */
export function withMarkLock(doc: ShareDoc, locked: boolean): ShareDoc {
  if (!!doc.markLocked === locked) return doc;
  if (locked) return { ...doc, markLocked: true };
  return { template: doc.template, photos: doc.photos };
}

/** A shape's finish on a photo (the default until one is set). */
export function finishOf(share: PhotoShare, shapeId: string): ShareFinish {
  return cleanFinish(share.finish[shapeId] ?? DEFAULT_FINISH);
}

const withPhoto = (doc: ShareDoc, photoId: string, change: (p: PhotoShare) => PhotoShare): ShareDoc =>
  ({ template: doc.template, photos: { ...doc.photos, [photoId]: change(photoShare(doc, photoId)) } });

export type ApplyScope = 'selected' | 'all-shapes' | 'all-photos';

/** Explicit finishing choices are independent of the export ticks. Ignore stale and duplicate IDs. */
export function selectedFinishShapes(share: PhotoShare, selected: readonly string[], focus: string | null): string[] {
  const included = new Set(selected);
  const fromSelection = share.shapes.filter((shape) => included.has(shape.id)).map((shape) => shape.id);
  if (fromSelection.length) return fromSelection;
  return focus && share.shapes.some((shape) => shape.id === focus) ? [focus] : [];
}

/**
 * Change the finish of the targets: this photo's selected edits (or, when none are selected, the format in focus), all of this
 * photo's shapes, or every shape of every photo (`allPhotoIds`, and the template for photos not opened yet).
 */
export function applyFinish(
  doc: ShareDoc, photoId: string, focusShape: string | null, scope: ApplyScope,
  change: (finish: ShareFinish) => ShareFinish, allPhotoIds: readonly string[] = [], selected: readonly string[] = [],
): ShareDoc {
  const update = (p: PhotoShare, ids: readonly string[]): PhotoShare => {
    const next = copyPhoto(p);
    for (const id of ids) {
      if (!next.shapes.some((s) => s.id === id)) continue;
      const before = finishOf(next, id);
      const after = cleanFinish(change(before));
      next.finish[id] = after;
      // Reveal what was just added, in the same undo step and for the same Save variant.
      // A saved or explicitly chosen clean view stays clean on unrelated edits.
      if (next.version[id] !== 'overlay' && (
        (hasText(after.overlay) && !hasText(before.overlay)) ||
        (hasWatermark(after.watermark) && !hasWatermark(before.watermark))
      )) next.version[id] = 'overlay';
    }
    return next;
  };
  if (scope === 'all-photos') {
    const photos: Record<string, PhotoShare> = { ...doc.photos };
    for (const id of new Set([...allPhotoIds, ...Object.keys(doc.photos), photoId])) {
      const p = photoShare(doc, id);
      photos[id] = update(p, p.shapes.map((s) => s.id));
    }
    const template = update(doc.template, doc.template.shapes.map((s) => s.id));
    return { template, photos };
  }
  return withPhoto(doc, photoId, (p) => {
    const ids = scope === 'all-shapes' ? p.shapes.map((s) => s.id)
      : selectedFinishShapes(p, selected, focusShape);
    return update(p, ids);
  });
}

/** How many shapes a change would reach, for the "Selected shapes (3)" words. */
export function scopeCount(doc: ShareDoc, photoId: string, scope: ApplyScope, allPhotoIds: readonly string[],
  selected: readonly string[] = [], focus: string | null = null): number {
  const p = photoShare(doc, photoId);
  if (scope === 'selected') return selectedFinishShapes(p, selected, focus).length;
  if (scope === 'all-shapes') return p.shapes.length;
  return allPhotoIds.length;
}

/** Add a shape to this photo, or to every photo (and the template). Ticked, so it is saved. */
export function addShape(doc: ShareDoc, photoId: string, preset: SharePresetId, aspect: number | undefined, everyPhoto: boolean, allPhotoIds: readonly string[] = []): ShareDoc {
  if (!presetById(preset) && preset !== 'custom') return doc;
  if (preset === 'custom' && !(finite(aspect) && aspect > 0)) return doc;
  const add = (p: PhotoShare): PhotoShare => {
    const next = copyPhoto(p);
    // A preset already on the canvas is not added twice; a custom ratio is.
    if (preset !== 'custom' && next.shapes.some((s) => s.preset === preset)) return next;
    const id = newShapeId(preset, next.shapes.map((s) => s.id));
    next.shapes.push(preset === 'custom' ? { id, preset, aspect } : { id, preset });
    next.selected.push(id);
    return next;
  };
  if (!everyPhoto) return withPhoto(doc, photoId, add);
  const photos: Record<string, PhotoShare> = { ...doc.photos };
  for (const id of new Set([...allPhotoIds, ...Object.keys(doc.photos), photoId])) photos[id] = add(photoShare(doc, id));
  return { template: add(doc.template), photos };
}

/** Copy this photo's shape, not its source photo or the shared template. */
export function duplicateShape(doc: ShareDoc, photoId: string, shapeId: string): { doc: ShareDoc; shapeId: string } | null {
  const photo = photoShare(doc, photoId);
  const at = photo.shapes.findIndex((shape) => shape.id === shapeId);
  // Kept share setups read up to 80 shapes. A copy must not disappear on reopening.
  if (at < 0 || photo.shapes.length >= MAX_SHARE_SHAPES) return null;
  const original = photo.shapes[at];
  const id = newShapeId(original.preset, photo.shapes.map((shape) => shape.id));
  photo.shapes.splice(at + 1, 0, { ...original, id });
  if (photo.selected.includes(shapeId)) photo.selected = photo.shapes.map((shape) => shape.id)
    .filter((candidate) => candidate === id || photo.selected.includes(candidate));
  const override = photo.overrides[shapeId];
  if (override) photo.overrides[id] = { ...override };
  if (photo.finish[shapeId]) photo.finish[id] = finishOf(photo, shapeId);
  if (photo.version[shapeId]) photo.version[id] = photo.version[shapeId];
  return { doc: { ...doc, photos: { ...doc.photos, [photoId]: photo } }, shapeId: id };
}

/** Remove a shape from this photo. Your frame always stays. */
export function removeShape(doc: ShareDoc, photoId: string, shapeId: string): ShareDoc {
  if (shapeId === 'frame') return doc;
  return withPhoto(doc, photoId, (p) => {
    const next = copyPhoto(p);
    next.shapes = next.shapes.filter((s) => s.id !== shapeId);
    next.selected = next.selected.filter((s) => s !== shapeId);
    delete next.overrides[shapeId]; delete next.finish[shapeId]; delete next.version[shapeId];
    return next;
  });
}

export function setSelected(doc: ShareDoc, photoId: string, shapeId: string, on: boolean): ShareDoc {
  return withPhoto(doc, photoId, (p) => {
    const next = copyPhoto(p);
    const has = next.selected.includes(shapeId);
    if (on && !has && next.shapes.some((s) => s.id === shapeId)) next.selected.push(shapeId);
    if (!on && has) next.selected = next.selected.filter((s) => s !== shapeId);
    next.selected = next.shapes.map((s) => s.id).filter((id) => next.selected.includes(id));
    return next;
  });
}

/** The person's reframing of one shape; null resets it to the automatic framing (double-click or R). */
export function setOverride(doc: ShareDoc, photoId: string, shapeId: string, override: ShapeOverride | null): ShareDoc {
  return withPhoto(doc, photoId, (p) => {
    const next = copyPhoto(p);
    if (override && finite(override.cx) && finite(override.cy)) next.overrides[shapeId] = { cx: clamp(override.cx, 0, 1), cy: clamp(override.cy, 0, 1), ...(finite(override.zoom) ? { zoom: clamp(override.zoom, 1, 8) } : {}) };
    else delete next.overrides[shapeId];
    return next;
  });
}

export function setVersion(doc: ShareDoc, photoId: string, shapeId: string, version: ShareVersion): ShareDoc {
  return withPhoto(doc, photoId, (p) => ({ ...copyPhoto(p), version: { ...p.version, [shapeId]: version } }));
}

/** The longest a person's own place words can be (one overlay line). */
export const MAX_PLACE_CHARS = 120;

/**
 * Set this photo's own words for the {Place} overlay field; empty words clear them, so the place from its GPS position
 * is used again. Never reaches another photo or the template.
 */
export function setSharePlace(doc: ShareDoc, photoId: string, text: string | null): ShareDoc {
  return withPhoto(doc, photoId, (p) => {
    const next = copyPhoto(p);
    const clean = typeof text === 'string' ? Array.from(text.replace(/[\u0000-\u001f\u007f]+/g, ' ')).slice(0, MAX_PLACE_CHARS).join('') : '';
    if (clean.trim()) next.place = clean; else delete next.place;
    return next;
  });
}

/** One file to make. */
export interface ShareOutput { photoId: string; shape: ShareShape; overlay: boolean }

/**
 * Every file of a save: each ticked shape of each photo in the version it shows (With overlay only when there is
 * something to draw), and, when `both` is on (save both clean and with overlay, on by default) and the shape has an
 * overlay, its other version too.
 */
export function shareOutputs(doc: ShareDoc, photoIds: readonly string[], both: boolean): ShareOutput[] {
  const out: ShareOutput[] = [];
  for (const photoId of photoIds) {
    const p = photoShare(doc, photoId);
    for (const shape of p.shapes) {
      if (!p.selected.includes(shape.id)) continue;
      const drawn = hasOverlay(finishOf(p, shape.id));
      const shownOverlay = drawn && p.version[shape.id] === 'overlay';
      out.push({ photoId, shape, overlay: shownOverlay });
      if (drawn && both) out.push({ photoId, shape, overlay: !shownOverlay });
    }
  }
  return out;
}

/**
 * A photo's Share set-up read back from storage (kept between sessions, V3 `shareKeep.ts`): every part is checked and
 * anything broken is dropped, never trusted. Your frame is always there. Null when the value is not a set-up at all.
 */
export function cleanPhotoShare(value: unknown): PhotoShare | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<Record<keyof PhotoShare, unknown>>;
  if (!Array.isArray(v.shapes)) return null;
  const shapes: ShareShape[] = [];
  for (const raw of v.shapes.slice(0, MAX_SHARE_SHAPES)) {
    const s = raw as Partial<ShareShape> | null;
    if (!s || typeof s.id !== 'string' || !s.id || s.id.length > 40 || shapes.some((x) => x.id === s.id)) continue;
    if (s.preset === 'custom') {
      if (finite(s.aspect) && s.aspect >= MIN_RATIO && s.aspect <= MAX_RATIO) shapes.push({ id: s.id, preset: 'custom', aspect: s.aspect });
    } else if (typeof s.preset === 'string' && presetById(s.preset as SharePresetId)) {
      shapes.push({ id: s.id, preset: s.preset as SharePresetId });
    }
  }
  if (!shapes.some((s) => s.id === 'frame')) shapes.unshift({ id: 'frame', preset: 'frame' });
  const ids = shapes.map((s) => s.id);
  const record = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {});
  const selected = Array.isArray(v.selected) ? ids.filter((id) => (v.selected as unknown[]).includes(id)) : [...ids];
  const overrides: Record<string, ShapeOverride> = {};
  for (const [id, raw] of Object.entries(record(v.overrides))) {
    const o = raw as Partial<ShapeOverride> | null;
    if (ids.includes(id) && o && finite(o.cx) && finite(o.cy)) overrides[id] = { cx: clamp(o.cx, 0, 1), cy: clamp(o.cy, 0, 1), ...(finite(o.zoom) ? { zoom: clamp(o.zoom, 1, 8) } : {}) };
  }
  const finish: Record<string, ShareFinish> = {};
  for (const [id, raw] of Object.entries(record(v.finish))) if (ids.includes(id) && raw && typeof raw === 'object') finish[id] = cleanFinish(raw as Partial<ShareFinish>);
  const version: Record<string, ShareVersion> = {};
  for (const [id, raw] of Object.entries(record(v.version))) if (ids.includes(id) && (raw === 'clean' || raw === 'overlay')) version[id] = raw;
  return { shapes, selected, overrides, finish, version };
}

/**
 * Bring kept set-ups (by photo id) into a document. A photo already set up in this window keeps what it has; the
 * same document comes back when nothing was added, so a caller can tell nothing changed.
 */
export function seedPhotos(doc: ShareDoc, kept: Readonly<Record<string, PhotoShare>>): ShareDoc {
  const fresh = Object.entries(kept).filter(([id]) => !doc.photos[id]);
  if (!fresh.length) return doc;
  return { template: doc.template, photos: { ...doc.photos, ...Object.fromEntries(fresh.map(([id, p]) => [id, copyPhoto(p)])) } };
}

/** A small, bounded Undo history of whole documents: each change is one step, however many photos it reached. */
export interface ShareHistory { past: ShareDoc[]; present: ShareDoc; future: ShareDoc[] }
export const MAX_SHARE_UNDO = 50;
export const startHistory = (doc: ShareDoc): ShareHistory => ({ past: [], present: doc, future: [] });
export function commit(h: ShareHistory, next: ShareDoc): ShareHistory {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-MAX_SHARE_UNDO), present: next, future: [] };
}
export const undo = (h: ShareHistory): ShareHistory => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h);
export const redo = (h: ShareHistory): ShareHistory => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h);
