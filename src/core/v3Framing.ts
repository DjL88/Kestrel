/**
 * InFlight V3 "Places": framing in two layers (owner decision, wireframe comments 30 Nov 2026).
 *
 *  1. The BASE FRAME, set in Edit's Frame tab: straighten, quarter turns, flip-free trim of distractions, any ratio.
 *     It is the ordinary `PhotoFraming` the 16-bit export already understands (src/core/photoFraming.ts,
 *     master16 `frameAndEditRgb16`), so this module only cleans it, reads and writes it as number fields, and offers
 *     "Frame on subject".
 *  2. Each SHARE SHAPE (4:5, 1:1, 9:16, ...) is framed INSIDE the base frame. Every shape inherits the base trim, and a
 *     shape can show a different part of it. Auto-framing per shape: the subject kept whole, placed on a third with
 *     room in front of it (lead room) and above it (headroom), the frame's edges never cutting the subject's box.
 *     With no subject, or an unsure one, the shape is simply the largest frame in the middle, and it says so.
 *
 * All rectangles are fractions (0..1) of the picture they sit in: the base frame of the upright picture (after quarter
 * turns), a shape of the base frame. Nothing here touches pixels or the original file.
 *
 * Pure: no DOM. Unit-tested in v3Framing.test.ts. P1 owns src/v3/engine/framing.ts; this is the maths it can call.
 */
import { cropRectangle, DEFAULT_FRAMING, MIN_CROP_SIZE, type PhotoFraming } from './photoFraming';
import { cleanPerspective } from './perspective';

export interface FrameRect { x0: number; y0: number; x1: number; y1: number }
/** A subject box as fractions of the upright picture (V3Box). */
export interface FrameBox { x: number; y: number; w: number; h: number }
export interface FrameSubject { box: FrameBox; confidence: 'high' | 'medium' | 'low' }

/** Room kept between the subject and a shape's edge, as a share of the shape (formatFraming.ts uses the same). */
export const SHAPE_MARGIN = 0.06;
/** Room kept above the subject, as a share of the shape's height, wherever the picture allows it. */
export const HEADROOM = 0.1;
/** Straighten limits of the Frame tab. */
export const MAX_STRAIGHTEN = 45;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

// ------------------------------------------------------------------ the base frame

/** A base frame with every value inside what the export accepts. Anything unreadable becomes the whole picture. */
export function cleanBaseFrame(value: Partial<PhotoFraming> | null | undefined): PhotoFraming {
  if (!value || typeof value !== 'object') return { ...DEFAULT_FRAMING };
  const turns = finite(value.turns) ? (((Math.round(value.turns) % 4) + 4) % 4) : 0;
  const straighten = finite(value.straighten) ? clamp(value.straighten, -MAX_STRAIGHTEN, MAX_STRAIGHTEN) : 0;
  const ratio = finite(value.ratio) && value.ratio > 0.05 && value.ratio < 20 ? value.ratio : null;
  const out: PhotoFraming = {
    ratio, turns, straighten,
    x: finite(value.x) ? clamp(value.x, 0, 1) : 0.5,
    y: finite(value.y) ? clamp(value.y, 0, 1) : 0.5,
  };
  if (finite(value.size) && value.size < 1) out.size = clamp(value.size, MIN_CROP_SIZE, 1);
  const keystone = cleanPerspective(value.perspective);
  if (keystone) out.perspective = keystone;
  if (value.free) out.free = true;
  return out;
}

/** The upright picture's size after the base frame's quarter turns. */
export function uprightSize(width: number, height: number, turns: number): { width: number; height: number } {
  return ((((turns % 4) + 4) % 4) % 2) ? { width: height, height: width } : { width, height };
}

/** Where the base frame sits on the upright picture, in fractions. */
export function baseRect(width: number, height: number, base: PhotoFraming): FrameRect {
  const up = uprightSize(width, height, base.turns);
  const crop = cropRectangle(up.width, up.height, base);
  return { x0: crop.x / up.width, y0: crop.y / up.height, x1: (crop.x + crop.width) / up.width, y1: (crop.y + crop.height) / up.height };
}

/** The base frame's size in pixels of the original (before any shape is cut from it). */
export function basePixels(width: number, height: number, base: PhotoFraming): { width: number; height: number } {
  const up = uprightSize(width, height, base.turns);
  const crop = cropRectangle(up.width, up.height, base);
  return { width: crop.width, height: crop.height };
}

/** The base frame that shows exactly this rectangle of the upright picture (free ratio). */
export function baseFrameForRect(width: number, height: number, base: Pick<PhotoFraming, 'turns' | 'straighten' | 'perspective'>, rect: FrameRect): PhotoFraming {
  const up = uprightSize(width, height, base.turns);
  const r = clampRect(rect);
  const w = (r.x1 - r.x0) * up.width, h = (r.y1 - r.y0) * up.height;
  const ratio = w / h;
  const largest = Math.min(up.width, up.height * ratio);
  return cleanBaseFrame({
    ratio, turns: base.turns, straighten: base.straighten, perspective: base.perspective, free: true,
    size: Math.min(1, w / largest), x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2,
  });
}

function clampRect(rect: FrameRect): FrameRect {
  const x0 = clamp(Math.min(rect.x0, rect.x1), 0, 1), x1 = clamp(Math.max(rect.x0, rect.x1), 0, 1);
  const y0 = clamp(Math.min(rect.y0, rect.y1), 0, 1), y1 = clamp(Math.max(rect.y0, rect.y1), 0, 1);
  const minW = MIN_CROP_SIZE, minH = MIN_CROP_SIZE;
  const w = Math.max(minW, x1 - x0), h = Math.max(minH, y1 - y0);
  const nx0 = clamp(x0, 0, 1 - w), ny0 = clamp(y0, 0, 1 - h);
  return { x0: nx0, y0: ny0, x1: nx0 + w, y1: ny0 + h };
}

/** Number fields for the Frame tab: position and size in % of the upright picture, angle in degrees. */
export interface FrameFields { x: number; y: number; width: number; height: number; angle: number }

const pct = (v: number) => Math.round(v * 10000) / 100;

export function frameFields(width: number, height: number, base: PhotoFraming): FrameFields {
  const r = baseRect(width, height, base);
  return { x: pct(r.x0), y: pct(r.y0), width: pct(r.x1 - r.x0), height: pct(r.y1 - r.y0), angle: Math.round(base.straighten * 10) / 10 };
}

/** The base frame from typed number fields. Missing fields keep their value; the frame always stays inside the picture. */
export function withFrameFields(width: number, height: number, base: PhotoFraming, fields: Partial<FrameFields>): PhotoFraming {
  const now = frameFields(width, height, base);
  const take = (v: number | undefined, fallback: number) => (finite(v) ? v : fallback) / 100;
  const w = clamp(take(fields.width, now.width), MIN_CROP_SIZE, 1);
  const h = clamp(take(fields.height, now.height), MIN_CROP_SIZE, 1);
  const x0 = clamp(take(fields.x, now.x), 0, 1 - w), y0 = clamp(take(fields.y, now.y), 0, 1 - h);
  const angle = finite(fields.angle) ? clamp(fields.angle, -MAX_STRAIGHTEN, MAX_STRAIGHTEN) : base.straighten;
  return baseFrameForRect(width, height, { turns: base.turns, straighten: angle, perspective: base.perspective }, { x0, y0, x1: x0 + w, y1: y0 + h });
}

/** Arrow keys: move the frame by 1% (10% with Shift), or with `resize` grow or shrink its right and bottom edges. */
export function nudgeFrame(width: number, height: number, base: PhotoFraming, dx: number, dy: number, resize = false, big = false): PhotoFraming {
  const step = big ? 10 : 1;
  const f = frameFields(width, height, base);
  return resize
    ? withFrameFields(width, height, base, { width: f.width + dx * step, height: f.height + dy * step })
    : withFrameFields(width, height, base, { x: f.x + dx * step, y: f.y + dy * step });
}

/** Is a subject one to frame round? Low confidence, a box outside the picture or with no size: no. */
export function trustedSubject(subject: FrameSubject | null | undefined): FrameBox | null {
  if (!subject || subject.confidence === 'low') return null;
  const { x, y, w, h } = subject.box;
  if (![x, y, w, h].every(finite) || w <= 0.005 || h <= 0.005 || x < -1e-6 || y < -1e-6 || x + w > 1 + 1e-6 || y + h > 1 + 1e-6) return null;
  return { x: clamp(x, 0, 1), y: clamp(y, 0, 1), w: Math.min(w, 1 - clamp(x, 0, 1)), h: Math.min(h, 1 - clamp(y, 0, 1)) };
}

export type FrameOnSubject = { ok: true; framing: PhotoFraming } | { ok: false; reason: 'unsure' };

/**
 * "Frame on subject" for the Frame tab: a free-ratio trim round the subject with generous room (the subject's own size
 * again on each side, more in front of it when it faces one way, and headroom), never past the picture. Unsure
 * subject: refused, so the frame stays whole.
 */
export function frameOnSubject(
  width: number, height: number, base: Pick<PhotoFraming, 'turns' | 'straighten' | 'perspective'>, subject: FrameSubject | null | undefined,
  facing: 'left' | 'right' | null = null,
): FrameOnSubject {
  const box = trustedSubject(subject);
  if (!box) return { ok: false, reason: 'unsure' };
  const roomX = Math.max(box.w, 0.08), roomY = Math.max(box.h, 0.08);
  const front = facing ? 1.6 : 1, back = facing ? 0.6 : 1;
  const left = facing === 'left' ? front : back, right = facing === 'right' ? front : back;
  const rect = {
    x0: box.x - roomX * left, x1: box.x + box.w + roomX * right,
    y0: box.y - roomY * 1.1, y1: box.y + box.h + roomY * 0.9,
  };
  return { ok: true, framing: baseFrameForRect(width, height, base, rect) };
}

// ------------------------------------------------------------------ shapes inside the base frame

/**
 * How a shape was framed, said to the person:
 * subject: round the subject on a third with room; tight: the whole subject but little room; cut: the subject is
 * larger than this shape can show (marked ⚠, never hidden); unsure: no trusted subject, the largest frame in the
 * middle; moved: placed by the person (the subject is still whole); moved-cut: placed by the person, subject cut.
 */
export type ShapeFit = 'subject' | 'tight' | 'cut' | 'unsure' | 'moved' | 'moved-cut';

export interface ShapeOverride {
  /** The shape's centre, as fractions of the base frame. */
  cx: number;
  cy: number;
  /** 1 = the largest frame of the shape; 2 = half its width. At most 8. */
  zoom?: number;
}

export interface ShapeFrame {
  /** The shape's rectangle, in fractions of the base frame. */
  rect: FrameRect;
  fit: ShapeFit;
  /** Which third the subject was placed on, across. */
  third: 'left' | 'centre' | 'right' | null;
}

export interface ShapeInput {
  /** The base frame's size in pixels (basePixels), so shapes keep their true aspect. */
  baseWidth: number;
  baseHeight: number;
  /** The shape's width over its height. */
  aspect: number;
  /** The subject box in fractions of the BASE frame (see subjectInBase), or null. */
  subject: FrameBox | null;
  /** Which way the subject faces or moves, when known (a hint only); room is left in front. */
  facing?: 'left' | 'right' | null;
  override?: ShapeOverride | null;
}

/** The subject box moved into base-frame fractions, or null when less than 90% of it lies inside the base frame. */
export function subjectInBase(subject: FrameSubject | null | undefined, base: FrameRect): FrameBox | null {
  const box = trustedSubject(subject);
  if (!box) return null;
  const bw = base.x1 - base.x0, bh = base.y1 - base.y0;
  if (!(bw > 0 && bh > 0)) return null;
  const x0 = Math.max(box.x, base.x0), x1 = Math.min(box.x + box.w, base.x1);
  const y0 = Math.max(box.y, base.y0), y1 = Math.min(box.y + box.h, base.y1);
  if (x1 <= x0 || y1 <= y0 || ((x1 - x0) * (y1 - y0)) / (box.w * box.h) < 0.9) return null;
  return { x: (x0 - base.x0) / bw, y: (y0 - base.y0) / bh, w: (x1 - x0) / bw, h: (y1 - y0) / bh };
}

/** The largest frame of `aspect` in the base frame, as shares of its width and height, at a zoom. */
function frameShare(baseWidth: number, baseHeight: number, aspect: number, zoom: number): { w: number; h: number } {
  const baseAspect = baseWidth / baseHeight;
  const w = Math.min(1, aspect / baseAspect) / zoom;
  const h = Math.min(1, baseAspect / aspect) / zoom;
  return { w, h };
}

/** A start position along one side: aim for `target`, then keep [low, high] if possible, then stay inside 0..1-size. */
function place(target: number, size: number, low: number | null, high: number | null): number {
  let at = target;
  if (low !== null && high !== null && low <= high) at = clamp(at, low, high);
  return clamp(at, 0, Math.max(0, 1 - size));
}

/** Does the rectangle hold the whole box (to within rounding)? */
export function holdsBox(rect: FrameRect, box: FrameBox): boolean {
  const e = 2e-6; // rectangles are rounded to 6 places
  return rect.x0 <= box.x + e && rect.y0 <= box.y + e && rect.x1 >= box.x + box.w - e && rect.y1 >= box.y + box.h - e;
}

/** Frame one shape inside the base frame. */
export function frameShape(input: ShapeInput): ShapeFrame | null {
  const { baseWidth, baseHeight, aspect } = input;
  if (![baseWidth, baseHeight, aspect].every(finite) || baseWidth <= 0 || baseHeight <= 0 || aspect <= 0) return null;
  const subject = input.subject && input.subject.w > 0 && input.subject.h > 0 ? input.subject : null;
  const zoom = clamp(finite(input.override?.zoom) ? input.override!.zoom! : 1, 1, 8);
  const share = frameShare(baseWidth, baseHeight, aspect, zoom);
  const make = (x0: number, y0: number): FrameRect => ({ x0: round6(x0), y0: round6(y0), x1: round6(x0 + share.w), y1: round6(y0 + share.h) });

  if (input.override && finite(input.override.cx) && finite(input.override.cy)) {
    const rect = make(place(input.override.cx - share.w / 2, share.w, null, null), place(input.override.cy - share.h / 2, share.h, null, null));
    return { rect, fit: subject && !holdsBox(rect, subject) ? 'moved-cut' : 'moved', third: null };
  }

  if (!subject) return { rect: make((1 - share.w) / 2, (1 - share.h) / 2), fit: 'unsure', third: null };

  const fitsWith = (margin: number) => subject.w <= share.w * (1 - 2 * margin) + 1e-9 && subject.h <= share.h * (1 - 2 * margin) + 1e-9;
  const margin = fitsWith(SHAPE_MARGIN) ? SHAPE_MARGIN : fitsWith(0) ? 0 : null;
  const cx = subject.x + subject.w / 2, cy = subject.y + subject.h / 2;

  if (margin === null) {
    // Larger than this shape can show: centred on the subject, which loses least, and marked as cut.
    return { rect: make(place(cx - share.w / 2, share.w, null, null), place(cy - share.h / 2, share.h, null, null)), fit: 'cut', third: null };
  }

  // Across: the subject's centre on a third, with room in front when it faces a way; else the third it is nearer to.
  let third: ShapeFrame['third'];
  if (input.facing === 'right') third = 'left';
  else if (input.facing === 'left') third = 'right';
  else third = Math.abs(cx - 0.5) < 0.04 ? 'centre' : cx < 0.5 ? 'left' : 'right';
  const across = third === 'left' ? 1 / 3 : third === 'right' ? 2 / 3 : 0.5;
  const mx = margin * share.w, my = margin * share.h;
  // The frame's edges never cross the subject: the start is kept between these two limits.
  const xLow = subject.x + subject.w + mx - share.w, xHigh = subject.x - mx;
  const x0 = place(cx - across * share.w, share.w, xLow, xHigh);

  // Down: a small subject sits a little above the middle; headroom above it wherever the picture allows.
  const down = subject.h < share.h / 2 ? 0.45 : 0.5;
  const head = Math.max(my, HEADROOM * share.h);
  const yLow = subject.y + subject.h + my - share.h;
  const yHigh = subject.y - head >= yLow ? subject.y - head : subject.y - my;
  const y0 = place(cy - down * share.h, share.h, yLow, yHigh);

  const rect = make(x0, y0);
  // Rounding or the picture's edge can still leave too little room: then it is tight, never cut.
  const roomy = rect.x0 <= subject.x - mx + 1e-6 && rect.x1 >= subject.x + subject.w + mx - 1e-6
    && rect.y0 <= subject.y - my + 1e-6 && rect.y1 >= subject.y + subject.h + my - 1e-6;
  const fit: ShapeFit = !holdsBox(rect, subject) ? 'cut' : margin === SHAPE_MARGIN && roomy ? 'subject' : 'tight';
  // Where the subject ended up decides the third that is reported.
  const at = (cx - rect.x0) / share.w;
  const reported: ShapeFrame['third'] = Math.abs(at - 0.5) < 0.08 ? 'centre' : at < 0.5 ? 'left' : 'right';
  return { rect, fit, third: share.w >= 1 - 1e-9 ? null : reported };
}

/** A shape's rectangle in whole pixels of the base frame, never larger than it. */
export function shapePixels(baseWidth: number, baseHeight: number, rect: FrameRect): { x: number; y: number; width: number; height: number } {
  const width = Math.max(1, Math.min(baseWidth, Math.round((rect.x1 - rect.x0) * baseWidth)));
  const height = Math.max(1, Math.min(baseHeight, Math.round((rect.y1 - rect.y0) * baseHeight)));
  return {
    x: clamp(Math.round(rect.x0 * baseWidth), 0, baseWidth - width),
    y: clamp(Math.round(rect.y0 * baseHeight), 0, baseHeight - height),
    width, height,
  };
}

/** A shape's rectangle on the upright picture (for "Show Share shapes" guides drawn over the whole photo in Edit). */
export function shapeOnPicture(base: FrameRect, shape: FrameRect): FrameRect {
  const bw = base.x1 - base.x0, bh = base.y1 - base.y0;
  return { x0: base.x0 + shape.x0 * bw, y0: base.y0 + shape.y0 * bh, x1: base.x0 + shape.x1 * bw, y1: base.y0 + shape.y1 * bh };
}

/** British English drafts of the fit words, for the integrator to add to src/i18n/areas/v3 (export.ts / Share). */
export const SHAPE_FIT_WORDS_EN: Readonly<Record<string, string>> = {
  shapeFitSubject: 'Subject kept whole, on a third, with room in front',
  shapeFitTight: 'Subject kept whole, with little room',
  shapeFitCut: '⚠ The subject is larger than this shape: it is cut. Check it.',
  shapeFitUnsure: 'Not sure where the subject is: the middle of the frame',
  shapeFitMoved: 'Placed by you',
  shapeFitMovedCut: '⚠ Placed by you: the subject is cut',
  frameOnSubjectUnsure: 'Not sure where the subject is, so the frame stays whole.',
};
