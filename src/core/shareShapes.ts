/**
 * InFlight V3 "Places", Share: the shapes on the Formats canvas and what each one makes (owner decisions, wireframe
 * comments 30 Nov 2026).
 *
 * Share starts with "Your frame" (the base frame set in Edit's Frame tab, whole) and "+ Add a shape" offers presets:
 * every common social platform's shapes, most used first (Instagram, Facebook, TikTok, YouTube, X, LinkedIn, Pinterest,
 * Threads, Bluesky, WhatsApp, Snapchat), wide 16:9 and 3:2, prints A0 to A7 and the common inch sizes, and a custom
 * ratio, for this photo or for every photo. Each shape is framed INSIDE the base frame by `v3Framing.frameShape` (subject whole, on
 * a third, room in front; unsure subject = the middle, said plainly), and the person can drag it to reframe.
 *
 * Every file is full size for its shape: the shape's rectangle of the base frame, in its own pixels. Nothing is ever
 * made larger than the photo gives. A print shape states the pixels per inch it would print at, in words.
 *
 * Pure: no DOM. Unit-tested in shareShapes.test.ts.
 */
import { formatById } from './exportFormats';
import { frameShape, shapePixels, type FrameBox, type ShapeFit, type ShapeOverride } from './v3Framing';

/** Social platforms on the "+ Add a shape" sheet, most used first (owner, 30 Nov 2026). Brand names are never translated. */
export const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'tiktok', 'youtube', 'x', 'linkedin', 'pinterest', 'threads', 'bluesky', 'whatsapp', 'snapchat'] as const;
export type SocialPlatformId = (typeof SOCIAL_PLATFORMS)[number];
export const PLATFORM_NAMES: Readonly<Record<SocialPlatformId, string>> = {
  instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', youtube: 'YouTube', x: 'X', linkedin: 'LinkedIn', pinterest: 'Pinterest',
  threads: 'Threads', bluesky: 'Bluesky', whatsapp: 'WhatsApp', snapchat: 'Snapchat',
};

/** What a social shape is for, in words (translated): post, square, wide, story, reel... */
export type ShapeUse = 'portrait' | 'square' | 'landscape' | 'story' | 'reel' | 'shorts' | 'thumbnail' | 'pin' | 'status' | 'post';

/** A print size: ISO A sizes (mm) and the common inch sizes. */
export const PRINT_SIZES = [
  { id: 'a0', mm: [841, 1189] }, { id: 'a1', mm: [594, 841] }, { id: 'a2', mm: [420, 594] }, { id: 'a3', mm: [297, 420] },
  { id: 'a4', mm: [210, 297] }, { id: 'a5', mm: [148, 210] }, { id: 'a6', mm: [105, 148] }, { id: 'a7', mm: [74, 105] },
  { id: 'in4x6', inch: [4, 6] }, { id: 'in5x7', inch: [5, 7] }, { id: 'in6x8', inch: [6, 8] }, { id: 'in8x10', inch: [8, 10] },
  { id: 'in8x12', inch: [8, 12] }, { id: 'in10x15', inch: [10, 15] }, { id: 'in11x14', inch: [11, 14] }, { id: 'in12x16', inch: [12, 16] },
  { id: 'in12x18', inch: [12, 18] }, { id: 'in16x20', inch: [16, 20] }, { id: 'in20x30', inch: [20, 30] }, { id: 'in24x36', inch: [24, 36] },
] as const;
type PrintId = (typeof PRINT_SIZES)[number]['id'];

type SocialId =
  | 'ig45' | 'ig11' | 'ig191' | 'story' | 'reel'
  | 'fb45' | 'fb43' | 'fb191' | 'fbstory'
  | 'tiktok'
  | 'yt169' | 'shorts'
  | 'x169' | 'x11'
  | 'li191' | 'li11' | 'li45'
  | 'pin23'
  | 'th45' | 'th11'
  | 'bs169' | 'bs45'
  | 'wastatus'
  | 'snap';

export type SharePresetId = 'frame' | SocialId | 'wide169' | 'r32' | PrintId | 'custom';

export interface SharePreset {
  id: SharePresetId;
  /** Width over height; null = the base frame's own shape ("Your frame"). */
  aspect: number | null;
  /** Paper size in millimetres (portrait), for print shapes. */
  paper?: { width: number; height: number };
  /** Inch sizes are named in inches; A sizes in millimetres. */
  unit?: 'mm' | 'in';
  /** Turns with the photo: on a wide photo a print or 3:2 shape lies on its side. */
  follow?: boolean;
  /** Shown in the "+ Add a shape" sheet. */
  group: 'yours' | 'social' | 'other' | 'print';
  platform?: SocialPlatformId;
  use?: ShapeUse;
}

const social = (id: SocialId, platform: SocialPlatformId, use: ShapeUse, aspect: number): SharePreset => ({ id, aspect, group: 'social', platform, use });

export const SHARE_PRESETS: readonly SharePreset[] = [
  { id: 'frame', aspect: null, group: 'yours' },
  social('ig45', 'instagram', 'portrait', 4 / 5), social('ig11', 'instagram', 'square', 1), social('ig191', 'instagram', 'landscape', 1.91),
  social('story', 'instagram', 'story', 9 / 16), social('reel', 'instagram', 'reel', 9 / 16),
  social('fb45', 'facebook', 'portrait', 4 / 5), social('fb43', 'facebook', 'post', 4 / 3), social('fb191', 'facebook', 'landscape', 1.91), social('fbstory', 'facebook', 'story', 9 / 16),
  social('tiktok', 'tiktok', 'post', 9 / 16),
  social('yt169', 'youtube', 'thumbnail', 16 / 9), social('shorts', 'youtube', 'shorts', 9 / 16),
  social('x169', 'x', 'landscape', 16 / 9), social('x11', 'x', 'square', 1),
  social('li191', 'linkedin', 'landscape', 1.91), social('li11', 'linkedin', 'square', 1), social('li45', 'linkedin', 'portrait', 4 / 5),
  social('pin23', 'pinterest', 'pin', 2 / 3),
  social('th45', 'threads', 'portrait', 4 / 5), social('th11', 'threads', 'square', 1),
  social('bs169', 'bluesky', 'landscape', 16 / 9), social('bs45', 'bluesky', 'portrait', 4 / 5),
  social('wastatus', 'whatsapp', 'status', 9 / 16),
  social('snap', 'snapchat', 'story', 9 / 16),
  { id: 'wide169', aspect: 16 / 9, group: 'other' },
  { id: 'r32', aspect: 3 / 2, follow: true, group: 'other' },
  ...PRINT_SIZES.map((p): SharePreset => {
    const mm = 'mm' in p ? p.mm : [p.inch[0] * 25.4, p.inch[1] * 25.4];
    return { id: p.id, aspect: mm[0] / mm[1], paper: { width: mm[0], height: mm[1] }, unit: 'mm' in p ? 'mm' : 'in', follow: true, group: 'print' };
  }),
];

/** A print size's name: "A2 · 420 × 594 mm" or "8 × 10 in". */
export function printSizeName(id: SharePresetId): string | null {
  const p = PRINT_SIZES.find((x) => x.id === id);
  if (!p) return null;
  return 'mm' in p ? `${p.id.toUpperCase()} · ${p.mm[0]} × ${p.mm[1]} mm` : `${p.inch[0]} × ${p.inch[1]} in`;
}

export const presetById = (id: SharePresetId): SharePreset | undefined => SHARE_PRESETS.find((p) => p.id === id);

/** One shape on the canvas. `id` is unique on a photo; a custom shape carries its own ratio. */
export interface ShareShape {
  id: string;
  preset: SharePresetId;
  /** Only for 'custom': width over height. */
  aspect?: number;
}

export const YOUR_FRAME: ShareShape = { id: 'frame', preset: 'frame' };
/** Share starts with "Your frame" only (owner, 30 Nov); every other shape comes from "+ Add a shape". */
export const DEFAULT_SHAPES: readonly ShareShape[] = [YOUR_FRAME];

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
  const tag = shape.preset === 'frame' ? (/^frame-[0-9]+$/.test(shape.id) ? shape.id : '') : presetById(shape.preset)?.group === 'print' ? shape.preset.replace(/^in/, '') + (shape.preset.startsWith('in') ? 'in' : '') : ratioLabel(aspect).replace(':', 'x');
  const stem = [`${base}-inflight`, tag, overlay ? 'overlay' : ''].filter(Boolean).join('-');
  let candidate = `${stem}.${ext}`;
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${stem}-${n}.${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Each social shape's size as the platform shows it, from V2's export formats (`exportFormats.ts`) where V2 had one,
 * else the platform's usual size. Platforms change these, so the words say "about" (V2's own caution). Always stated
 * on the shape; only applied when the person turns on "At each platform's size", and then only ever made SMALLER.
 */
const V2_FORMAT_OF: Partial<Record<SharePresetId, string>> = {
  ig45: 'ig-45', ig11: 'ig-11', story: 'ig-story', reel: 'ig-story', fb45: 'fb-45', fb191: 'fb-wide', fbstory: 'fb-story',
  tiktok: 'tt-story', x169: 'x-wide', x11: 'x-11', pin23: 'pin-23', th11: 'th-11',
};
const OWN_PIXELS: Partial<Record<SharePresetId, readonly [number, number]>> = {
  ig191: [1080, 566], fb43: [1200, 900], yt169: [1280, 720], shorts: [1080, 1920], li191: [1200, 627], li11: [1200, 1200],
  li45: [1080, 1350], th45: [1080, 1350], bs169: [2000, 1125], bs45: [1600, 2000], wastatus: [1080, 1920], snap: [1080, 1920],
};

/** The platform's own pixel size for a social shape (width × height), or null for any other shape. */
export function platformPixels(preset: SharePresetId): { width: number; height: number } | null {
  const v2 = V2_FORMAT_OF[preset];
  const format = v2 ? formatById(v2) : undefined;
  if (format && format.width > 0 && format.height > 0) return { width: format.width, height: format.height };
  const own = OWN_PIXELS[preset];
  return own ? { width: own[0], height: own[1] } : null;
}

/** How far a shape's ratio may differ from its platform's own pixel ratio and still be trimmed to it (1.91 against 1080 × 566). */
const PLATFORM_TRIM = 0.01;

/**
 * The size a file is saved at when "At each platform's size" is on: the shape's full-size pixels scaled DOWN to the
 * platform's size. Null when the shape has no platform size or is already that small or smaller: nothing is ever enlarged.
 *
 * `source` is the part of the full-size picture that is scaled. A shape's ratio is rounded (1.91:1) while each platform
 * asks for exact pixels (Instagram 1080 × 566, Facebook 1200 × 630, LinkedIn 1200 × 627), so scaling the whole shape
 * landed a pixel or three short. When the two ratios are within 1%, the few extra rows or columns are trimmed evenly
 * from both edges first, and the file is then exactly the platform's size: no stretch and no padding.
 */
export function platformFit(preset: SharePresetId, output: { width: number; height: number }): { width: number; height: number; source: { x: number; y: number; width: number; height: number } } | null {
  const target = platformPixels(preset);
  if (!target || !(output.width >= 1 && output.height >= 1)) return null;
  const want = target.width / target.height, have = output.width / output.height;
  if (Math.abs(have / want - 1) <= PLATFORM_TRIM) {
    // Trim to the platform's ratio (the longer side loses a few pixels), centred.
    const sw = have > want ? Math.max(1, Math.round(output.height * want)) : output.width;
    const sh = have > want ? output.height : Math.max(1, Math.round(output.width / want));
    if (!(target.width < sw && target.height <= sh) && !(target.width <= sw && target.height < sh)) return null;
    return { width: target.width, height: target.height, source: { x: Math.floor((output.width - sw) / 2), y: Math.floor((output.height - sh) / 2), width: sw, height: sh } };
  }
  const scale = Math.min(target.width / output.width, target.height / output.height);
  if (!(scale < 1)) return null;
  return {
    width: Math.max(1, Math.round(output.width * scale)), height: Math.max(1, Math.round(output.height * scale)),
    source: { x: 0, y: 0, width: output.width, height: output.height },
  };
}
