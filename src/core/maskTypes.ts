import { validMotionBlur, type MotionBlur } from './motionBlur';
import { MIXER_BANDS, type MixerBand } from './curveMixer';

export const COLOUR_POP_CHOICES = [...MIXER_BANDS, 'monochrome'] as const;
export type ColourPop = MixerBand | 'monochrome' | 'sampled';
export const COLOUR_POP_WIDTH = { min: 4, normal: 14, max: 120 } as const;
export function validColourPop(value: unknown): value is ColourPop {
  return value === 'sampled' || (COLOUR_POP_CHOICES as readonly unknown[]).includes(value);
}

/** Controls a mask can adjust locally, tone and colour first, then detail. */
export const LOCAL_KEYS = ['exposure', 'brightness', 'warmth', 'colour', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'vibrance', 'texture', 'clarity', 'sharpen', 'denoise'] as const;
/** The local controls that need neighbouring pixels, so a mask using them cannot be processed in separate bands. */
export const LOCAL_DETAIL_KEYS = ['texture', 'clarity', 'sharpen', 'denoise', 'denoiseLuminance'] as const;
export type LocalKey = (typeof LOCAL_KEYS)[number];
/** Every key a stored mask may carry: the sliders above, plus luminance (grain) noise reduction, which TrueDetail's
 * regional denoise sets per region (stronger on the background, gentler on subjects and eyes). Same 0 to 2 range as
 * `PhotoEdit.denoiseLuminance`. */
export const MASK_EDIT_KEYS = [...LOCAL_KEYS, 'denoiseLuminance'] as const;
export type MaskEditKey = (typeof MASK_EDIT_KEYS)[number];
export type LocalEdit = Partial<Record<MaskEditKey, number>>;
/** The two noise-reduction keys: the only ones a common-source denoise pair may carry. */
export const isDenoiseKey = (key: string): boolean => key === 'denoise' || key === 'denoiseLuminance';

export interface BrushStroke {
  /** Radius in widths of the framed photo. */
  radius: number;
  erase: boolean;
  /** Flat x, y pairs, each 0 to 1 across the framed photo. */
  points: number[];
}

/**
 * Positions are 0 to 1 across the framed photo (after crop and rotation). Lengths are in widths of the photo,
 * so shapes stay round whatever the aspect ratio. Changing the crop afterwards moves the masks with the crop box.
 */
/** A low-resolution probability map from subject detection. One byte per cell, base64 encoded, row by row. */
export interface SubjectGrid { w: number; h: number; data: string }

export type MaskShape =
  | { kind: 'linear'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'radial'; cx: number; cy: number; rx: number; ry: number; /** Clockwise in image coordinates; absent in older recipes means zero. */ angle?: number }
  | { kind: 'brush'; strokes: BrushStroke[] }
  /**
   * Picks pixels by brightness (0 black to 1 white, as shown on screen): shadows, highlights, blacks, whites or a custom range.
   * Strength is full between `low` and `high` and eases off over the mask's softness. Computed from the picture itself, so it
   * follows later edits to it. Needs pixels to be measured: with none, it selects nothing.
   */
  | { kind: 'tonal'; band: TonalBand; low: number; high: number }
  /**
   * Found by the on-device model for the framing named by framingKey. Strokes refine it: paint adds, erase removes.
   * Invert gives the background.
   */
  | { kind: 'subject'; grid: SubjectGrid; framingKey: string; confidence: 'high' | 'medium' | 'low'; strokes: BrushStroke[];
      /**
       * Optional fine outline for the area around the subject (0 to 1 across the framed photo), refined against the
       * photo's own pixels. Used inside `region` wherever no brush stroke has touched; `grid` stays the whole-photo
       * fallback, so older versions of InFlight still read the mask.
       */
      detail?: SubjectDetail;
      /**
       * A soft area inside the object detector's box, made when the outline model was unavailable, or an area chosen by
       * Select similar area (similar colour and brightness, no model). Never an outline: labelled approximate.
       */
      approximate?: boolean;
      /**
       * What drew the area, so the editor can say so: the subject outline pack (SAM 2.1, on this device) or the built-in,
       * model-free method. Absent in older recipes (then unknown, and nothing is claimed).
       */
      drawnBy?: MaskDrawnBy };

/** What drew a subject-kind area (see `drawnBy`). */
export type MaskDrawnBy = 'outline-pack' | 'built-in';
export const MASK_DRAWN_BY: readonly MaskDrawnBy[] = ['outline-pack', 'built-in'];

export type TonalBand = 'shadows' | 'highlights' | 'blacks' | 'whites' | 'range';
export const TONAL_BANDS: readonly TonalBand[] = ['shadows', 'highlights', 'blacks', 'whites', 'range'];
/** The brightness range each preset picks. 'range' starts as the midtones and is then set by hand. */
export const TONAL_PRESETS: Record<TonalBand, { low: number; high: number }> = {
  shadows: { low: 0, high: 0.35 }, highlights: { low: 0.65, high: 1 }, blacks: { low: 0, high: 0.12 }, whites: { low: 0.88, high: 1 }, range: { low: 0.3, high: 0.7 },
};

/** A subject outline at finer resolution for one rectangle of the framed photo. */
export interface SubjectDetail { region: { x: number; y: number; w: number; h: number }; grid: SubjectGrid }

/** Restrict a mask by another one: only where it overlaps (intersect), or everywhere except it (subtract). */
export interface MaskLimit { id: string; mode: 'intersect' | 'subtract' }

/** How one part changes a mask: add the other mask's area, subtract it, or keep only the overlap. */
export type MaskPartMode = 'add' | 'subtract' | 'intersect';
/** Another mask combined into this one, by that mask's own shape. Parts apply in order. */
export interface MaskPart { id: string; mode: MaskPartMode }
export const MAX_MASK_PARTS = 4;
const PART_MODES: readonly MaskPartMode[] = ['add', 'subtract', 'intersect'];

/** The parts a mask combines, in order: its `parts`, or an older single `limit` read as one part. */
export function maskParts(mask: Pick<Mask, 'parts' | 'limit'>): MaskPart[] {
  return mask.parts ? mask.parts.map((part) => ({ ...part })) : mask.limit ? [{ ...mask.limit }] : [];
}

/** True when another mask's shape changes this one (a part or an older limit). */
export function isCombined(mask: Pick<Mask, 'parts' | 'limit'>): boolean {
  return maskParts(mask).length > 0;
}

export type Mask = MaskShape & {
  id: string;
  /**
   * Older single restriction. A mask with `parts` keeps its first restricting part here too, so an older InFlight that
   * does not know `parts` narrows the mask rather than spreading its edit over the whole picture.
   */
  limit?: MaskLimit;
  /** Other masks combined into this one, in order. When present, `limit` is ignored. */
  parts?: MaskPart[];
  invert: boolean;
  /** 0 is a crisp edge, 1 is the softest transition. */
  feather: number;
  edit: LocalEdit;
  /** Keep one hue in this area, or deliberately set it all to monochrome. Absent is off. */
  colourPop?: ColourPop;
  /** Sampled hue in degrees. Present only for a sampled Colour Pop. */
  colourPopSample?: number;
  /** Fully retained on either side of the hue, in degrees; the edge softens beyond this. */
  colourPopWidth?: number;
  /** Switched off by the person: kept (shape, strokes, sliders) but not drawn or exported until switched back on. */
  hidden?: boolean;
  /** Direction and distance for conventional, protected motion blur. Omitted when off. */
  motionBlur?: MotionBlur;
};

export const MAX_MASKS = 12;

export function usesDetail(masks: Mask[] | undefined): boolean {
  return !!masks?.some((mask) => LOCAL_DETAIL_KEYS.some((key) => !!mask.edit[key]) || (!mask.hidden && validMotionBlur(mask.motionBlur)));
}

/** A mask changes the picture only when it is switched on and has at least one slider set. */
export function maskIsActive(mask: Mask): boolean {
  return !mask.hidden && (validMotionBlur(mask.motionBlur) || validColourPop(mask.colourPop) || MASK_EDIT_KEYS.some((key) => !!mask.edit[key]));
}

export function hasActiveMasks(masks: Mask[] | undefined): boolean {
  return !!masks?.some(maskIsActive);
}

export function createTonalMask(band: TonalBand, id: string): Mask {
  return { id, kind: 'tonal', band, ...TONAL_PRESETS[band], invert: false, feather: 0.5, edit: {} };
}

export function createMask(kind: Exclude<Mask['kind'], 'subject' | 'tonal'>, id: string): Mask {
  const common = { id, invert: false, feather: 0.5, edit: {} as LocalEdit };
  if (kind === 'linear') return { ...common, kind, x1: 0.5, y1: 0.12, x2: 0.5, y2: 0.55 };
  if (kind === 'radial') return { ...common, kind, cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.18, angle: 0 };
  return { ...common, kind: 'brush', strokes: [], feather: 0.6 };
}

/** Identifies the crop and rotation a subject was detected for, so a later change can be flagged. */
export function framingKey(framing: { ratio: number | null; turns: number; straighten: number; x: number; y: number; size?: number } | undefined): string {
  const f = framing ?? { ratio: null, turns: 0, straighten: 0, x: 0.5, y: 0.5 };
  return [f.ratio === null ? 'o' : f.ratio.toFixed(4), f.turns, f.straighten.toFixed(2), f.x.toFixed(4), f.y.toFixed(4), (f.size ?? 1).toFixed(3)].join('|');
}

/** The recipe stores strokes against the base mask, before inversion is applied. */
export function createBrushStroke(points: number[], radius: number, erase: boolean, inverted: boolean): BrushStroke {
  return { points: points.map((value) => Math.round(value * 10000) / 10000), radius, erase: erase !== inverted };
}

/** Select similar area's masks (src/v2/engineClient/useTapSelect.ts) carry this id prefix. */
export const SIMILAR_MASK_PREFIX = 'similar-';

/**
 * A mask made by Select similar area: an area of similar colour and brightness, never a found subject. Kept out of
 * anything that treats a subject-kind mask as the subject, and named for what it is.
 */
export const isSimilarAreaMask = (mask: Pick<Mask, 'id' | 'kind'>): boolean => mask.kind === 'subject' && mask.id.startsWith(SIMILAR_MASK_PREFIX);

export function createSubjectMask(id: string, grid: SubjectGrid, key: string, confidence: 'high' | 'medium' | 'low', detail?: SubjectDetail | null): Extract<Mask, { kind: 'subject' }> {
  return { id, kind: 'subject', grid, framingKey: key, confidence, strokes: [], invert: false, feather: 0.5, edit: {}, ...(detail ? { detail } : {}) };
}

/** A base64 grid of w × h bytes within the sizes InFlight writes. */
function validGrid(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { w, h, data } = value as Record<string, unknown>;
  if (!Number.isInteger(w) || !Number.isInteger(h) || !finite(w, 8, 512) || !finite(h, 8, 512)) return false;
  const cells = (w as number) * (h as number);
  const expectedPadding = (3 - cells % 3) % 3;
  return typeof data === 'string' && data.length === 4 * Math.ceil(cells / 3) && /^[A-Za-z0-9+/]*={0,2}$/.test(data) &&
    (data.match(/=+$/)?.[0].length ?? 0) === expectedPadding;
}

function validDetail(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'object' || value === null) return false;
  const { region, grid } = value as Record<string, unknown>;
  if (typeof region !== 'object' || region === null) return false;
  const { x, y, w, h } = region as Record<string, unknown>;
  return finite(x, 0, 1) && finite(y, 0, 1) && finite(w, 0.001, 1) && finite(h, 0.001, 1) &&
    (x as number) + (w as number) <= 1.000001 && (y as number) + (h as number) <= 1.000001 && validGrid(grid);
}

const finite = (value: unknown, low: number, high: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;

export function validMasks(value: unknown): value is Mask[] {
  if (!Array.isArray(value) || value.length > MAX_MASKS) return false;
  const ids = new Set<string>();
  return value.every((raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
    const mask = raw as Record<string, unknown>;
    if (typeof mask.id !== 'string' || !mask.id || typeof mask.invert !== 'boolean' || !finite(mask.feather, 0, 1)) return false;
    if (ids.has(mask.id) || (mask.hidden !== undefined && typeof mask.hidden !== 'boolean')) return false;
    ids.add(mask.id);
    if (mask.motionBlur !== undefined && !validMotionBlur(mask.motionBlur)) return false;
    if (mask.limit !== undefined) {
      const limit = mask.limit as Record<string, unknown> | null;
      if (typeof limit !== 'object' || limit === null || typeof limit.id !== 'string' || !limit.id || limit.id === mask.id ||
        (limit.mode !== 'intersect' && limit.mode !== 'subtract')) return false;
    }
    if (mask.parts !== undefined) {
      if (!Array.isArray(mask.parts) || mask.parts.length > MAX_MASK_PARTS) return false;
      const used = new Set<string>();
      if (!mask.parts.every((raw) => {
        if (typeof raw !== 'object' || raw === null) return false;
        const part = raw as Record<string, unknown>;
        if (typeof part.id !== 'string' || !part.id || part.id === mask.id || used.has(part.id)) return false;
        used.add(part.id);
        return PART_MODES.includes(part.mode as MaskPartMode);
      })) return false;
    }
    if (mask.colourPop !== undefined && !validColourPop(mask.colourPop)) return false;
    if (mask.colourPop === 'sampled' ? !finite(mask.colourPopSample, 0, 359.999) : mask.colourPopSample !== undefined) return false;
    if (mask.colourPopWidth !== undefined && (mask.colourPop === undefined || mask.colourPop === 'monochrome' ||
        !finite(mask.colourPopWidth, COLOUR_POP_WIDTH.min, COLOUR_POP_WIDTH.max))) return false;
    const edit = mask.edit;
    if (typeof edit !== 'object' || edit === null || Array.isArray(edit)) return false;
    if (!Object.entries(edit).every(([key, number]) => (MASK_EDIT_KEYS as readonly string[]).includes(key) && finite(number, isDenoiseKey(key) ? 0 : -2, 2))) return false;
    if (mask.kind === 'linear') return ['x1', 'y1', 'x2', 'y2'].every((key) => finite(mask[key], -2, 3));
    if (mask.kind === 'radial') return finite(mask.cx, -2, 3) && finite(mask.cy, -2, 3) && finite(mask.rx, 0.001, 5) && finite(mask.ry, 0.001, 5) && (mask.angle === undefined || finite(mask.angle, -180, 180));
    const strokesValid = (strokes: unknown) => Array.isArray(strokes) && strokes.length <= 300 && strokes.every((stroke) => {
      if (typeof stroke !== 'object' || stroke === null) return false;
      const { radius, erase, points } = stroke as Record<string, unknown>;
      return finite(radius, 0.001, 0.5) && typeof erase === 'boolean' && Array.isArray(points) && points.length % 2 === 0 &&
        points.length <= 6000 && points.every((point) => finite(point, -1, 2));
    });
    if (mask.kind === 'tonal') return TONAL_BANDS.includes(mask.band as TonalBand) && finite(mask.low, 0, 1) && finite(mask.high, 0, 1) && (mask.low as number) < (mask.high as number);
    if (mask.kind === 'brush') return strokesValid(mask.strokes);
    if (mask.kind === 'subject') {
      if (!validGrid(mask.grid) || !validDetail(mask.detail)) return false;
      if (mask.drawnBy !== undefined && !MASK_DRAWN_BY.includes(mask.drawnBy as MaskDrawnBy)) return false;
      return typeof mask.framingKey === 'string' && mask.framingKey.length <= 80 &&
        ['high', 'medium', 'low'].includes(mask.confidence as string) && strokesValid(mask.strokes);
    }
    return false;
  });
}

/**
 * True when the only change between two mask lists is to adjustment strengths (a mask's sliders) or edge softness:
 * the same masks, shapes, strokes and order. The editor then hides the mask highlight briefly, so it doesn't cover the
 * change being judged. Moving, painting, adding or deleting a mask is not an adjustment and keeps the highlight.
 */
export function onlyAdjustmentsChanged(before: readonly Mask[], after: readonly Mask[]): boolean {
  if (before.length !== after.length || before.length === 0) return false;
  const shape = (mask: Mask) => JSON.stringify({ ...mask, edit: undefined, feather: undefined, motionBlur: undefined, colourPop: undefined, colourPopSample: undefined, colourPopWidth: undefined });
  let changed = false;
  for (let i = 0; i < before.length; i += 1) {
    if (before[i] === after[i]) continue;
    if (shape(before[i]) !== shape(after[i])) return false;
    changed = true;
  }
  return changed;
}
