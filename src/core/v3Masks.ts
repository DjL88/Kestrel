/**
 * InFlight V3 "Places": the Local areas tool's mask builders (spec section 4, More › Local areas; P2).
 *
 * Every builder returns a mask of the ordinary recipe kinds (src/core/maskTypes.ts), so the 16-bit export, the V2
 * renderer and the GPU preview draw it with no new code. Nothing here is a learned model:
 *  - Subject and Background come from the classical subject (src/core/classicalSubject.ts) and are refused at low
 *    confidence, with the reason, rather than guessed.
 *  - Similar area takes the result of `selectSimilar` (src/core/similarArea.ts, colour and brightness only) and is
 *    always labelled approximate.
 *  - Gradient, Oval and Brush are shapes the person places; Brightness range is the tonal preset.
 *  - "Limit to brightness range" intersects a layer with a helper tonal mask that carries no adjustment of its own, so
 *    a gradient limited to the highlights is a model-free sky.
 *
 * V3 shows at most six layers (V3_MAX_LAYERS); helper masks do not count as layers but the whole list stays inside the
 * recipe's MAX_MASKS. Positions are 0..1 across the framed photo; lengths are in widths of the photo (maskTypes.ts).
 *
 * Pure: no DOM. Unit-tested in v3Masks.test.ts.
 */
import {
  createBrushStroke, createMask, createSubjectMask, createTonalMask, MAX_MASKS, SIMILAR_MASK_PREFIX, TONAL_PRESETS,
  validMasks, type BrushStroke, type LocalEdit, type Mask, type MaskDrawnBy, type SubjectGrid, type TonalBand,
} from './maskTypes';

/** Layers the V3 Local areas list holds. */
export const V3_MAX_LAYERS = 6;
/**
 * The 13 sliders each V3 layer offers, in three groups as on Adjust (owner, 1 Dec 2026): all eight of V2's per-mask
 * sliders (src/v2/engineClient/maskOps.ts MASK_SLIDERS) plus five of V3's own. Light: Exposure, Contrast, Highlights,
 * Shadows, Whites, Blacks. Colour: Warmth, Saturation. Detail: Texture, Clarity, Sharpen, Colour noise (`denoise`, V2's
 * "Colour denoise") and Grain noise (`denoiseLuminance`, V2's "Grain denoise"). The first five keep V3's old order.
 */
export const V3_LAYER_GROUPS = [
  { id: 'light', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
  { id: 'colour', keys: ['warmth', 'colour'] },
  { id: 'detail', keys: ['texture', 'clarity', 'sharpen', 'denoise', 'denoiseLuminance'] },
] as const;
export const V3_LAYER_KEYS = V3_LAYER_GROUPS.flatMap((group) => group.keys);
export type V3LayerKey = (typeof V3_LAYER_GROUPS)[number]['keys'][number];
/**
 * Each layer slider's range. Sharpen and both noise sliders only add (0..2). Saturation stops short of -2, which is black
 * and white in the renderer, so a slider never turns an area monochrome by surprise (the same limit as Adjust).
 */
export function layerRange(key: V3LayerKey): readonly [number, number] {
  if (key === 'denoise' || key === 'denoiseLuminance' || key === 'sharpen') return [0, 2];
  if (key === 'colour') return [-1.5, 1.5];
  return [-2, 2];
}
/** Helper masks (a layer's brightness limit) carry this suffix. */
export const RANGE_HELPER_SUFFIX = '~range';

export type V3LayerKind = 'subject' | 'background' | 'similar' | 'tapped' | 'gradient' | 'oval' | 'brush' | 'range';

/** Why a layer could not be made. Each is an i18n key in the V3 area once prefixed with `maskRefused`. */
export type MaskRefusal = 'noSubject' | 'lowConfidence' | 'full' | 'spreads' | 'nothingSelected' | 'invalid';

export type MaskBuild = { ok: true; mask: Mask } | { ok: false; reason: MaskRefusal };

/** British English drafts for the refusal and kind keys, for the integrator to add to src/i18n/areas/v3 (adjust.ts). */
export const V3_MASK_WORDS_EN: Readonly<Record<string, string>> = {
  maskRefusedNoSubject: 'No subject was found in this photo, so there is nothing to select.',
  maskRefusedLowConfidence: 'Not sure where the subject is, so it is not offered. Try Similar area or Brush.',
  maskRefusedFull: 'Six areas is the most. Remove one to add another.',
  maskRefusedSpreads: 'That spread over most of the photo, so nothing was changed. Try a smaller spot.',
  maskRefusedNothingSelected: 'Nothing similar was found there.',
  maskRefusedInvalid: 'That area could not be made.',
  maskKindSubject: 'Subject',
  maskKindBackground: 'Background',
  maskKindSimilar: 'Similar area (approximate)',
  maskKindTapped: 'Tapped area',
  maskKindGradient: 'Gradient',
  maskKindOval: 'Oval',
  maskKindBrush: 'Brush',
  maskKindRange: 'Brightness range',
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round4 = (v: number) => Math.round(v * 10000) / 10000;

export const isRangeHelper = (mask: Pick<Mask, 'id'>) => mask.id.endsWith(RANGE_HELPER_SUFFIX);
const helperIdFor = (id: string) => `${id}${RANGE_HELPER_SUFFIX}`;

/** The kind a stored mask is shown as in the V3 list. */
export function layerKind(mask: Mask): V3LayerKind {
  if (mask.kind === 'subject') {
    if (mask.id.startsWith(SIMILAR_MASK_PREFIX) || mask.approximate) return mask.drawnBy === 'outline-pack' && !mask.approximate ? 'tapped' : 'similar';
    return mask.invert ? 'background' : 'subject';
  }
  if (mask.kind === 'linear') return 'gradient';
  if (mask.kind === 'radial') return 'oval';
  if (mask.kind === 'tonal') return 'range';
  return 'brush';
}

/** The layers the list shows (helpers left out), in recipe order. */
export function v3Layers(masks: readonly Mask[] | undefined): Mask[] {
  return (masks ?? []).filter((mask) => !isRangeHelper(mask));
}

/** True when another layer can be added. */
export function canAddLayer(masks: readonly Mask[] | undefined): boolean {
  return v3Layers(masks).length < V3_MAX_LAYERS && (masks?.length ?? 0) < MAX_MASKS;
}

/**
 * A fresh id not used in the list: `${prefix}1`, `${prefix}2`, ... An id is also taken when a Similar or tapped area
 * holds it under SIMILAR_MASK_PREFIX (similarLayer adds the prefix), so a second tapped area never collides with the first.
 */
export function nextMaskId(masks: readonly Mask[] | undefined, prefix = 'v3-area-'): string {
  const used = new Set((masks ?? []).map((m) => (m.id.startsWith(SIMILAR_MASK_PREFIX) ? m.id.slice(SIMILAR_MASK_PREFIX.length) : m.id)));
  let n = 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

// ------------------------------------------------------------------ builders

export interface SubjectForMask { grid: SubjectGrid; confidence: 'high' | 'medium' | 'low'; method?: string }

/** What drew a subject found by the pipeline: its method 'subject-outline' is the outline pack, anything else built in. */
export const subjectDrawnBy = (method: string | undefined): MaskDrawnBy => (method === 'subject-outline' ? 'outline-pack' : 'built-in');

/**
 * The subject as a layer, recording what drew it (the outline pack's SAM 2.1 outline, or the built-in subject).
 * Refused with no subject, or at low confidence (never a guess).
 */
export function subjectLayer(id: string, subject: SubjectForMask | null | undefined, framingKey: string): MaskBuild {
  if (!subject || subject.method === 'none') return { ok: false, reason: 'noSubject' };
  if (subject.confidence === 'low') return { ok: false, reason: 'lowConfidence' };
  const mask: Mask = { ...createSubjectMask(id, subject.grid, framingKey, subject.confidence), drawnBy: subjectDrawnBy(subject.method) };
  return validMasks([mask]) ? { ok: true, mask } : { ok: false, reason: 'invalid' };
}

/** The background: the subject inverted. Refused exactly when Subject is. */
export function backgroundLayer(id: string, subject: SubjectForMask | null | undefined, framingKey: string): MaskBuild {
  const built = subjectLayer(id, subject, framingKey);
  return built.ok ? { ok: true, mask: { ...built.mask, invert: true } } : built;
}

/** What `selectSimilar` returns, structurally (so this module does not import the selection code). */
export interface SimilarResult { mask: { w: number; h: number; data: string }; share: number; refused: null | 'spreads' }

/**
 * A tapped area as a layer. Built in (`selectSimilar`, colour and brightness only): approximate, low confidence. Drawn
 * by the outline pack (SAM 2.1 points, edge refined on the photo): an object's outline, medium confidence, not labelled
 * approximate. Either way the layer records what drew it.
 */
export function similarLayer(id: string, selection: SimilarResult | null | undefined, framingKey: string, drawnBy: MaskDrawnBy = 'built-in'): MaskBuild {
  if (!selection) return { ok: false, reason: 'nothingSelected' };
  if (selection.refused === 'spreads') return { ok: false, reason: 'spreads' };
  if (!(selection.share > 0)) return { ok: false, reason: 'nothingSelected' };
  const grid: SubjectGrid = { w: selection.mask.w, h: selection.mask.h, data: selection.mask.data };
  const maskId = id.startsWith(SIMILAR_MASK_PREFIX) ? id : `${SIMILAR_MASK_PREFIX}${id}`;
  const mask: Mask = drawnBy === 'outline-pack'
    ? { ...createSubjectMask(maskId, grid, framingKey, 'medium'), drawnBy }
    : { ...createSubjectMask(maskId, grid, framingKey, 'low'), approximate: true, drawnBy };
  return validMasks([mask]) ? { ok: true, mask } : { ok: false, reason: 'invalid' };
}

/** A gradient from (x1, y1), full strength, to (x2, y2), none. Defaults to a sky gradient from the top. */
export function gradientLayer(id: string, from = { x: 0.5, y: 0 }, to = { x: 0.5, y: 0.5 }): MaskBuild {
  const base = createMask('linear', id);
  if (base.kind !== 'linear' || ![from.x, from.y, to.x, to.y].every(finite)) return { ok: false, reason: 'invalid' };
  const mask: Mask = { ...base, x1: round4(clamp(from.x, -2, 3)), y1: round4(clamp(from.y, -2, 3)), x2: round4(clamp(to.x, -2, 3)), y2: round4(clamp(to.y, -2, 3)) };
  return validMasks([mask]) ? { ok: true, mask } : { ok: false, reason: 'invalid' };
}

/** An oval: centre, radii (in widths of the photo) and angle in degrees. */
export function ovalLayer(id: string, shape: { cx: number; cy: number; rx: number; ry: number; angle?: number } = { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.18 }): MaskBuild {
  if (![shape.cx, shape.cy, shape.rx, shape.ry].every(finite)) return { ok: false, reason: 'invalid' };
  const base = createMask('radial', id);
  const mask: Mask = {
    ...base, kind: 'radial', cx: round4(clamp(shape.cx, -2, 3)), cy: round4(clamp(shape.cy, -2, 3)),
    rx: round4(clamp(shape.rx, 0.001, 5)), ry: round4(clamp(shape.ry, 0.001, 5)), angle: wrapAngle(shape.angle ?? 0),
  } as Mask;
  return validMasks([mask]) ? { ok: true, mask } : { ok: false, reason: 'invalid' };
}

/** An empty brush layer; strokes are added with `addStrokes`. */
export function brushLayer(id: string): MaskBuild {
  return { ok: true, mask: createMask('brush', id) };
}

/** A brightness range layer from a preset, or a custom range. */
export function rangeLayer(id: string, band: TonalBand = 'highlights', range?: { low: number; high: number }): MaskBuild {
  const mask = createTonalMask(band, id);
  if (mask.kind !== 'tonal') return { ok: false, reason: 'invalid' };
  if (range) {
    if (!finite(range.low) || !finite(range.high)) return { ok: false, reason: 'invalid' };
    const low = clamp(Math.min(range.low, range.high), 0, 1), high = clamp(Math.max(range.low, range.high), 0, 1);
    if (high - low < 0.01) return { ok: false, reason: 'invalid' };
    mask.low = round4(low); mask.high = round4(high);
  }
  return validMasks([mask]) ? { ok: true, mask } : { ok: false, reason: 'invalid' };
}

// ------------------------------------------------------------------ list operations (each one Undo step for the caller)

export type ListResult = { ok: true; masks: Mask[] } | { ok: false; reason: MaskRefusal };

/** Add a built layer at the end. Refused at six layers, or when the id is taken. */
export function addLayer(masks: readonly Mask[] | undefined, build: MaskBuild): ListResult {
  if (!build.ok) return build;
  const list = [...(masks ?? [])];
  if (!canAddLayer(list)) return { ok: false, reason: 'full' };
  if (list.some((m) => m.id === build.mask.id)) return { ok: false, reason: 'invalid' };
  const next = [...list, build.mask];
  return validMasks(next) ? { ok: true, masks: next } : { ok: false, reason: 'invalid' };
}

/** Remove a layer, its brightness-limit helper, and any reference other masks hold to either. */
export function removeLayer(masks: readonly Mask[] | undefined, id: string): Mask[] {
  const gone = new Set([id, helperIdFor(id)]);
  return (masks ?? []).filter((m) => !gone.has(m.id)).map((m) => {
    const parts = m.parts?.filter((p) => !gone.has(p.id));
    const next: Mask = { ...m, edit: { ...m.edit } };
    if (m.limit && gone.has(m.limit.id)) delete next.limit;
    if (m.parts) { if (parts && parts.length) next.parts = parts; else delete next.parts; }
    return next;
  });
}

/** Change one mask; anything that leaves the list invalid is refused and the list returned unchanged. */
export function updateLayer(masks: readonly Mask[], id: string, change: (mask: Mask) => Mask): Mask[] {
  const next = masks.map((m) => (m.id === id ? change({ ...m, edit: { ...m.edit } }) : m));
  return validMasks(next) ? next : [...masks];
}

export const showLayer = (masks: readonly Mask[], id: string, shown: boolean) =>
  updateLayer(masks, id, (m) => { const next = { ...m }; if (shown) delete next.hidden; else next.hidden = true; return next; });

export const invertLayer = (masks: readonly Mask[], id: string) => updateLayer(masks, id, (m) => ({ ...m, invert: !m.invert }));

export const featherLayer = (masks: readonly Mask[], id: string, feather: number) =>
  updateLayer(masks, id, (m) => ({ ...m, feather: finite(feather) ? round4(clamp(feather, 0, 1)) : m.feather }));

/** Set one of a layer's sliders, inside its range (`layerRange`). 0 removes the key. */
export function setLayerValue(masks: readonly Mask[], id: string, key: V3LayerKey, value: number): Mask[] {
  return updateLayer(masks, id, (m) => {
    const edit: LocalEdit = { ...m.edit };
    const [min, max] = layerRange(key);
    const v = finite(value) ? clamp(value, min, max) : 0;
    if (v === 0) delete edit[key]; else edit[key] = Math.round(v * 100) / 100;
    return { ...m, edit };
  });
}

/**
 * Limit a layer to a brightness range (the intersect), or change the range it is limited to. The range lives in a
 * helper tonal mask with no adjustment of its own. `band` null removes the limit.
 */
export function limitToBrightness(masks: readonly Mask[], id: string, band: TonalBand | null, range?: { low: number; high: number }): Mask[] {
  const target = masks.find((m) => m.id === id);
  if (!target || isRangeHelper(target)) return [...masks];
  const helperId = helperIdFor(id);
  if (band === null) return removeLimit(masks, id);
  const helper = rangeLayer(helperId, band, range ?? TONAL_PRESETS[band]);
  if (!helper.ok) return [...masks];
  const without = masks.filter((m) => m.id !== helperId);
  if (without.length >= MAX_MASKS) return [...masks];
  // The helper sits just before its layer, so the renderer has it when the layer asks for its shape.
  const at = without.findIndex((m) => m.id === id);
  const limited: Mask = { ...target, edit: { ...target.edit }, parts: [...(target.parts ?? []).filter((p) => p.id !== helperId), { id: helperId, mode: 'intersect' }] };
  // Older readers that know only `limit` still narrow the layer rather than spread it.
  if (!limited.limit) limited.limit = { id: helperId, mode: 'intersect' };
  const next = [...without.slice(0, at), helper.mask, limited, ...without.slice(at + 1)];
  return validMasks(next) ? next : [...masks];
}

function removeLimit(masks: readonly Mask[], id: string): Mask[] {
  const helperId = helperIdFor(id);
  return masks.filter((m) => m.id !== helperId).map((m) => {
    if (m.id !== id) return m;
    const next: Mask = { ...m, edit: { ...m.edit } };
    const parts = m.parts?.filter((p) => p.id !== helperId);
    if (parts && parts.length) next.parts = parts; else delete next.parts;
    if (m.limit?.id === helperId) delete next.limit;
    return next;
  });
}

/** The brightness range a layer is limited to, or null. */
export function brightnessLimitOf(masks: readonly Mask[], id: string): { band: TonalBand; low: number; high: number } | null {
  const helper = masks.find((m) => m.id === helperIdFor(id));
  return helper && helper.kind === 'tonal' ? { band: helper.band, low: helper.low, high: helper.high } : null;
}

// ------------------------------------------------------------------ number fields (every handle can be typed)

/** Number fields for an oval: centre in % of the photo, size in % of its width, angle in degrees. */
export interface OvalFields { centreX: number; centreY: number; width: number; height: number; angle: number }
/** Number fields for a gradient: start and end in % of the photo. */
export interface GradientFields { startX: number; startY: number; endX: number; endY: number }

const pct = (v: number) => Math.round(v * 1000) / 10;

export function ovalFields(mask: Mask): OvalFields | null {
  if (mask.kind !== 'radial') return null;
  return { centreX: pct(mask.cx), centreY: pct(mask.cy), width: pct(mask.rx * 2), height: pct(mask.ry * 2), angle: mask.angle ?? 0 };
}

export function withOvalFields(mask: Mask, fields: Partial<OvalFields>): Mask {
  if (mask.kind !== 'radial') return mask;
  const take = (v: number | undefined, fallback: number) => (finite(v) ? v : fallback);
  return {
    ...mask, edit: { ...mask.edit },
    cx: round4(clamp(take(fields.centreX, pct(mask.cx)) / 100, -2, 3)),
    cy: round4(clamp(take(fields.centreY, pct(mask.cy)) / 100, -2, 3)),
    rx: round4(clamp(take(fields.width, pct(mask.rx * 2)) / 200, 0.001, 5)),
    ry: round4(clamp(take(fields.height, pct(mask.ry * 2)) / 200, 0.001, 5)),
    angle: wrapAngle(take(fields.angle, mask.angle ?? 0)),
  };
}

export function gradientFields(mask: Mask): GradientFields | null {
  if (mask.kind !== 'linear') return null;
  return { startX: pct(mask.x1), startY: pct(mask.y1), endX: pct(mask.x2), endY: pct(mask.y2) };
}

export function withGradientFields(mask: Mask, fields: Partial<GradientFields>): Mask {
  if (mask.kind !== 'linear') return mask;
  const take = (v: number | undefined, fallback: number) => round4(clamp((finite(v) ? v : fallback * 100) / 100, -2, 3));
  return { ...mask, edit: { ...mask.edit }, x1: take(fields.startX, mask.x1), y1: take(fields.startY, mask.y1), x2: take(fields.endX, mask.x2), y2: take(fields.endY, mask.y2) };
}

/** Arrow keys move a handle: 1% a press, 10% with Shift. */
export function nudgeOval(mask: Mask, dx: number, dy: number, big = false): Mask {
  const f = ovalFields(mask);
  if (!f) return mask;
  const step = big ? 10 : 1;
  return withOvalFields(mask, { centreX: f.centreX + dx * step, centreY: f.centreY + dy * step });
}

function wrapAngle(angle: number): number {
  if (!finite(angle)) return 0;
  let a = ((angle + 180) % 360 + 360) % 360 - 180;
  if (a === -180 && angle > 0) a = 180;
  return Math.round(a * 10) / 10;
}

// ------------------------------------------------------------------ brush strokes, including a pencil's pressure

/** One sampled pointer position: x, y across the framed photo (0..1); pressure 0..1 (a mouse or finger sends 0.5). */
export interface BrushPoint { x: number; y: number; pressure?: number }

/** Pressure scales the radius between these shares of the chosen size (a light touch draws thinner). */
export const PRESSURE_MIN_SCALE = 0.35;
export const PRESSURE_MAX_SCALE = 1.25;
/** A new stroke starts when the pressure-scaled radius changes by more than this share. */
const RADIUS_STEP = 0.15;

/** The radius a point draws at: pen pressure scales it; no pressure (mouse, finger) is the chosen size. */
export function radiusForPressure(baseRadius: number, pressure: number | undefined, isPen: boolean): number {
  const base = clamp(finite(baseRadius) ? baseRadius : 0.05, 0.001, 0.5);
  if (!isPen || !finite(pressure) || pressure <= 0) return base;
  const scale = PRESSURE_MIN_SCALE + (PRESSURE_MAX_SCALE - PRESSURE_MIN_SCALE) * clamp(pressure, 0, 1);
  return round4(clamp(base * scale, 0.001, 0.5));
}

/**
 * A drag of points as recipe strokes. A stroke has one radius, so a pen drag is split where its pressure-scaled radius
 * changes; the pieces overlap by one point so the line is unbroken. Points outside -1..2 are dropped.
 */
export function strokesFromPoints(points: readonly BrushPoint[], baseRadius: number, erase: boolean, inverted: boolean, isPen = false): BrushStroke[] {
  const usable = points.filter((p) => finite(p.x) && finite(p.y) && p.x >= -1 && p.x <= 2 && p.y >= -1 && p.y <= 2);
  if (!usable.length) return [];
  const strokes: BrushStroke[] = [];
  let run: BrushPoint[] = [];
  let radius = radiusForPressure(baseRadius, usable[0].pressure, isPen);
  const flush = () => {
    if (!run.length) return;
    // Long drags are split as the recipe allows at most 3,000 points (6,000 numbers) per stroke.
    for (let start = 0; start < run.length; start += 2999) {
      const piece = run.slice(Math.max(0, start - 1), start + 2999);
      strokes.push(createBrushStroke(piece.flatMap((p) => [p.x, p.y]), radius, erase, inverted));
    }
  };
  for (const point of usable) {
    const r = radiusForPressure(baseRadius, point.pressure, isPen);
    if (run.length && Math.abs(r - radius) > radius * RADIUS_STEP) {
      const last = run[run.length - 1];
      flush();
      run = [last];
      radius = r;
    }
    run.push(point);
  }
  flush();
  return strokes;
}

/** Add strokes to a brush (or subject) layer. At most 300 strokes; the oldest are kept and the new ones refused past it. */
export function addStrokes(masks: readonly Mask[], id: string, strokes: readonly BrushStroke[]): Mask[] {
  return updateLayer(masks, id, (m) => {
    if (m.kind !== 'brush' && m.kind !== 'subject') return m;
    const room = Math.max(0, 300 - m.strokes.length);
    return { ...m, strokes: [...m.strokes, ...strokes.slice(0, room)] } as Mask;
  });
}

// ------------------------------------------------------------------ storage

/** Masks to JSON and back. Anything the recipe validator refuses comes back as null, never half-read. */
export function masksToJson(masks: readonly Mask[]): string {
  return JSON.stringify(masks);
}

export function masksFromJson(text: string): Mask[] | null {
  try {
    const value: unknown = JSON.parse(text);
    return validMasks(value) && v3Layers(value).length <= V3_MAX_LAYERS ? value : null;
  } catch {
    return null;
  }
}
