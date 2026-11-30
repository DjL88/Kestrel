/**
 * InFlight V3 "Places", Share: the shapes on the Formats canvas and what each one makes (owner decisions, wireframe
 * comments 30 Nov 2026).
 *
 * Share starts with "Your frame" (the base frame set in Edit's Frame tab, whole) and "+ Add a shape" offers presets:
 * Instagram 4:5, 1:1 and 1.91:1, a 9:16 story, Facebook 4:3, wide 16:9, 3:2, print A4 and A3, and a custom ratio, for
 * this photo or for every photo. Each shape is framed INSIDE the base frame by `v3Framing.frameShape` (subject whole, on
 * a third, room in front; unsure subject = the middle, said plainly), and the person can drag it to reframe.
 *
 * Every file is full size for its shape: the shape's rectangle of the base frame, in its own pixels. Nothing is ever
 * made larger than the photo gives. A print shape states the pixels per inch it would print at, in words.
 *
 * Pure: no DOM. Unit-tested in shareShapes.test.ts.
 */
import { frameShape, shapePixels, type FrameBox, type ShapeFit, type ShapeOverride } from './v3Framing';

export type SharePresetId = 'frame' | 'ig45' | 'ig11' | 'ig191' | 'story' | 'fb43' | 'wide169' | 'r32' | 'a4' | 'a3' | 'custom';

export interface SharePreset {
  id: SharePresetId;
  /** Width over height; null = the base frame's own shape ("Your frame"). */
  aspect: number | null;
  /** Paper size in millimetres (portrait), for print shapes. */
  paper?: { width: number; height: number };
  /** Turns with the photo: on a wide photo a print or 3:2 shape lies on its side. */
  follow?: boolean;
  /** Shown in the "+ Add a shape" sheet. */
  group: 'yours' | 'social' | 'print';
}

export const SHARE_PRESETS: readonly SharePreset[] = [
  { id: 'frame', aspect: null, group: 'yours' },
  { id: 'ig45', aspect: 4 / 5, group: 'social' },
  { id: 'ig11', aspect: 1, group: 'social' },
  { id: 'ig191', aspect: 1.91, group: 'social' },
  { id: 'story', aspect: 9 / 16, group: 'social' },
  { id: 'fb43', aspect: 4 / 3, group: 'social' },
  { id: 'wide169', aspect: 16 / 9, group: 'social' },
  { id: 'r32', aspect: 3 / 2, follow: true, group: 'print' },
  { id: 'a4', aspect: 210 / 297, paper: { width: 210, height: 297 }, follow: true, group: 'print' },
  { id: 'a3', aspect: 297 / 420, paper: { width: 297, height: 420 }, follow: true, group: 'print' },
];

export const presetById = (id: SharePresetId): SharePreset | undefined => SHARE_PRESETS.find((p) => p.id === id);

/** One shape on the canvas. `id` is unique on a photo; a custom shape carries its own ratio. */
export interface ShareShape {
  id: string;
  preset: SharePresetId;
  /** Only for 'custom': width over height. */
  aspect?: number;
}

export const YOUR_FRAME: ShareShape = { id: 'frame', preset: 'frame' };
/** Share starts with "Your frame" and Instagram 4:5 (the phone wireframe); the rest come from "+ Add a shape". */
export const DEFAULT_SHAPES: readonly ShareShape[] = [YOUR_FRAME, { id: 'ig45', preset: 'ig45' }];

export const MIN_RATIO = 0.2;
export const MAX_RATIO = 5;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** "5:4", "1.91:1", "2x3", "2 × 3" or "1.5" as width over height; null when it is not a usable ratio (0.2 to 5). */
export function parseRatio(text: string): number | null {
  const t = String(text ?? '').trim().replace(',', '.');
  const pair = /^(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)$/i.exec(t);
  const value = pair ? Number(pair[1]) / Number(pair[2]) : /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : NaN;
  return finite(value) && value >= MIN_RATIO && value <= MAX_RATIO ? Math.round(value * 10000) / 10000 : null;
}

/** "4:5", "1.91:1", "16:9": a ratio in words for a custom shape's label. */
export function ratioLabel(aspect: number): string {
  for (let h = 1; h <= 20; h += 1) {
    const w = aspect * h;
    if (Math.round(w) >= 1 && Math.abs(Math.round(w) / h - aspect) < 0.0005 && Math.round(w) <= 40) return `${Math.round(w)}:${h}`;
  }
  return `${Math.round(aspect * 100) / 100}:1`;
}

/** A shape id for a new shape on a photo: the preset's id, else `custom-2`, `custom-3`... */
export function newShapeId(preset: SharePresetId, taken: readonly string[]): string {
  if (preset !== 'custom' && !taken.includes(preset)) return preset;
  for (let n = 2; ; n += 1) { const id = `${preset}-${n}`; if (!taken.includes(id)) return id; }
}

/** The shape's width over height on a base frame of this size (print and 3:2 shapes turn with a wide photo). */
export function shapeAspect(shape: ShareShape, baseWidth: number, baseHeight: number): number {
  if (shape.preset === 'custom') return finite(shape.aspect) && shape.aspect > 0 ? shape.aspect : 1;
  const preset = presetById(shape.preset);
  if (!preset || preset.aspect === null) return baseWidth / baseHeight;
  const portrait = preset.aspect < 1, wide = baseWidth > baseHeight;
  if (preset.follow && wide === portrait) return 1 / preset.aspect;
  return preset.aspect;
}

/** How well a print would come out at this many pixels per inch, in words (never a colour alone). */
export type PrintQuality = 'sharp' | 'good' | 'soft';
export const printQuality = (ppi: number): PrintQuality => (ppi >= 300 ? 'sharp' : ppi >= 200 ? 'good' : 'soft');

export interface ShapePlan {
  shapeId: string;
  aspect: number;
  /** Whole pixels of the base frame the shape shows. */
  rect: { x: number; y: number; width: number; height: number };
  /** The file's size: the rectangle's own pixels (full size, never enlarged). */
  output: { width: number; height: number };
  /** How it was framed (v3Framing's words); 'whole' for Your frame. */
  fit: ShapeFit | 'whole';
  /** The shape's rectangle as fractions of the base frame (for previews and dragging). */
  frac: { x0: number; y0: number; x1: number; y1: number };
  /** Print shapes: pixels per inch at the paper size, and what that means. */
  print: { ppi: number; quality: PrintQuality } | null;
}

/**
 * Plan one shape on a base frame of `baseWidth` × `baseHeight` pixels. `subject` is in fractions of the base frame
 * (v3Framing.subjectInBase), or null when unsure. Null when a size is unusable.
 */
export function planShape(shape: ShareShape, baseWidth: number, baseHeight: number, subject: FrameBox | null, override?: ShapeOverride | null): ShapePlan | null {
  if (![baseWidth, baseHeight].every((v) => finite(v) && v >= 1)) return null;
  const W = Math.round(baseWidth), H = Math.round(baseHeight);
  const aspect = shapeAspect(shape, W, H);
  const preset = presetById(shape.preset);
  let frac: ShapePlan['frac'];
  let fit: ShapePlan['fit'];
  if (shape.preset === 'frame' && !override) {
    frac = { x0: 0, y0: 0, x1: 1, y1: 1 };
    fit = 'whole';
  } else {
    const framed = frameShape({ baseWidth: W, baseHeight: H, aspect, subject, override: override ?? null });
    if (!framed) return null;
    frac = framed.rect;
    fit = framed.fit;
  }
  const rect = shapePixels(W, H, frac);
  let print: ShapePlan['print'] = null;
  if (preset?.paper) {
    const longMm = Math.max(preset.paper.width, preset.paper.height), shortMm = Math.min(preset.paper.width, preset.paper.height);
    const ppi = Math.floor(Math.min(Math.max(rect.width, rect.height) / (longMm / 25.4), Math.min(rect.width, rect.height) / (shortMm / 25.4)));
    print = { ppi, quality: printQuality(ppi) };
  }
  return { shapeId: shape.id, aspect, rect, output: { width: rect.width, height: rect.height }, fit, frac, print };
}

/** A shape's centre after dragging by (dx, dy) fractions of the base frame, from where it is now. */
export function dragOverride(plan: Pick<ShapePlan, 'frac'>, dx: number, dy: number, zoom = 1): ShapeOverride {
  const cx = (plan.frac.x0 + plan.frac.x1) / 2 + (finite(dx) ? dx : 0);
  const cy = (plan.frac.y0 + plan.frac.y1) / 2 + (finite(dy) ? dy : 0);
  const w = plan.frac.x1 - plan.frac.x0, h = plan.frac.y1 - plan.frac.y0;
  // Kept inside the base frame: the shape never shows anything past its edge.
  const clamp = (v: number, half: number) => Math.min(1 - half, Math.max(half, v));
  return { cx: Math.round(clamp(cx, w / 2) * 1e6) / 1e6, cy: Math.round(clamp(cy, h / 2) * 1e6) / 1e6, zoom };
}

/** A file name for one shape of a photo: `DSC_1-inflight.jpg` for Your frame, `DSC_1-inflight-4x5-overlay.jpg`. */
export function shareFileName(name: string, shape: ShareShape, aspect: number, overlay: boolean, ext: 'jpg' | 'tif', used: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_') || 'photo';
  const tag = shape.preset === 'frame' ? '' : shape.preset === 'a4' || shape.preset === 'a3' ? shape.preset : ratioLabel(aspect).replace(':', 'x');
  const stem = [`${base}-inflight`, tag, overlay ? 'overlay' : ''].filter(Boolean).join('-');
  let candidate = `${stem}.${ext}`;
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${stem}-${n}.${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}
