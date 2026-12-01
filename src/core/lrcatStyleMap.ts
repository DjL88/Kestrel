/**
 * The Lightroom catalogue route for "Learn my style from my library": map the develop values that
 * tools/lightroom/read_lrcat.py reads from a catalogue copy (one JSON line per photo) to Kestrel's sliders, and
 * cross-check that mapping against the pixel fit (src/core/styleCalibration.ts) on the pairs both cover.
 *
 * The mapping is approximate and says so. Lightroom's Process 2012 sliders and Kestrel's sliders are different maths:
 * Lightroom's Exposure protects highlights, its Contrast is an S-curve about a scene-adaptive middle, its Whites and
 * Blacks move the ends of an adaptive curve. The factors below are first-order (same direction, similar size on a
 * typical photo), and each carries a stated uncertainty. Where the catalogue holds a value and a pixel fit exists for
 * the same photo, the cross-check measures how far apart they are; the app prefers the catalogue's values only for
 * sliders whose cross-check agrees, and the pixel fit otherwise. Parity with Lightroom is never claimed.
 *
 * Temperature and Tint are absolute in a catalogue (kelvin), so they only map when the white balance is "As Shot"
 * (warmth and tint 0); a custom white balance is left to the pixel fit. Texture, Clarity, Dehaze, sharpening and noise
 * reduction are read but not mapped (Kestrel's detail tools are different filters).
 */
import { FIT_KEYS, NEUTRAL_RECIPE, median, type FitKey, type FitRecipe } from './styleCalibration';

/** One photo from read_lrcat.py's JSON lines (the fields this module reads; others are ignored). */
export interface LrcatPhoto {
  camera?: string | null;
  iso?: number | null;
  /** The file's base name, or a 12-hex hash with --no-paths. Used only to match a pixel-fit pair, never stored. */
  file?: string;
  develop?: Record<string, unknown>;
}

export interface MappingRule {
  key: FitKey;
  /** Lightroom setting read. */
  from: string;
  /** Kestrel value = Lightroom value × factor (then clamped to the slider's range). */
  factor: number;
  /** Plain statement of how far off this can be on a typical photo, in Kestrel slider units. */
  uncertainty: number;
  note: string;
}

/** The documented mapping (Process Version 2012 and later). */
export const LR_RULES: readonly MappingRule[] = [
  { key: 'exposure', from: 'Exposure2012', factor: 1 / 0.4, uncertainty: 0.4, note: 'Kestrel exposure is 0.4 EV per unit; Lightroom also protects highlights, so bright photos read high.' },
  { key: 'contrast', from: 'Contrast2012', factor: 1 / 100, uncertainty: 0.3, note: 'Both steepen the middle; Lightroom pivots on the photo, Kestrel on mid-grey.' },
  { key: 'highlights', from: 'Highlights2012', factor: 1 / 100, uncertainty: 0.3, note: 'Same direction; Lightroom works on local contrast as well.' },
  { key: 'shadows', from: 'Shadows2012', factor: 1 / 100, uncertainty: 0.3, note: 'Same direction; Lightroom works on local contrast as well.' },
  { key: 'whites', from: 'Whites2012', factor: 1 / 100, uncertainty: 0.4, note: 'Lightroom moves the end of an adaptive curve; Kestrel moves the white point.' },
  { key: 'blacks', from: 'Blacks2012', factor: 1 / 100, uncertainty: 0.4, note: 'Lightroom moves the end of an adaptive curve; Kestrel moves the black point.' },
  { key: 'vibrance', from: 'Vibrance', factor: 1 / 100, uncertainty: 0.3, note: 'Both favour muted colours; the weighting differs.' },
  { key: 'colour', from: 'Saturation', factor: 1 / 100, uncertainty: 0.3, note: 'Lightroom -100 is monochrome; Kestrel saturation stops short of it here.' },
];

const LIMITS: Record<FitKey, readonly [number, number]> = {
  exposure: [-5, 5], contrast: [-2, 2], highlights: [-2, 2], shadows: [-2, 2], whites: [-2, 2], blacks: [-2, 2],
  warmth: [-1, 1], tint: [-1, 1], colour: [-1.5, 1.5], vibrance: [-2, 2],
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

export type LrLeftOut = 'no-develop' | 'old-process' | 'black-and-white' | 'local-adjustments';

export interface LrMapped {
  camera: string | null;
  iso: number | null;
  file?: string;
  /** Sliders the catalogue gave (others undefined: unknown, not 0). */
  values: Partial<FitRecipe>;
}

/** Map one catalogue photo, or say why it is not used. */
export function mapLrPhoto(photo: LrcatPhoto): LrMapped | { reason: LrLeftOut } {
  const d = photo.develop;
  if (!d || typeof d !== 'object') return { reason: 'no-develop' };
  const version = typeof d.ProcessVersion === 'string' ? parseFloat(d.ProcessVersion) : num(d.ProcessVersion);
  if (version !== null && version < 6.7) return { reason: 'old-process' };
  if (d.ConvertToGrayscale === true || d.ConvertToGrayscale === 'true') return { reason: 'black-and-white' };
  if (d.has_masks === true || d.has_local_adjustments === true) return { reason: 'local-adjustments' };
  const values: Partial<FitRecipe> = {};
  for (const rule of LR_RULES) {
    const v = num(d[rule.from]);
    if (v === null) continue;
    const [lo, hi] = LIMITS[rule.key];
    values[rule.key] = Math.round(Math.min(hi, Math.max(lo, v * rule.factor)) * 100) / 100;
  }
  if (d.WhiteBalance === 'As Shot') {
    values.warmth = 0;
    values.tint = 0;
  }
  return { camera: typeof photo.camera === 'string' ? photo.camera : null, iso: num(photo.iso), ...(photo.file ? { file: photo.file } : {}), values };
}

/** Parse read_lrcat.py's JSON-lines text. Unreadable lines are counted, never guessed at. */
export function readLrcatLines(text: string): { photos: LrcatPhoto[]; unreadable: number } {
  const photos: LrcatPhoto[] = [];
  let unreadable = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line) as unknown;
      if (v && typeof v === 'object') photos.push(v as LrcatPhoto);
      else unreadable += 1;
    } catch { unreadable += 1; }
  }
  return { photos, unreadable };
}

export interface CrossCheck {
  key: FitKey;
  /** Pairs with both a catalogue value and a pixel fit. */
  pairs: number;
  /** Median of (catalogue-mapped − pixel fit). */
  bias: number;
  /** Whether the two agree within the rule's stated uncertainty. */
  agrees: boolean;
}

/**
 * Compare catalogue-mapped values with the pixel fit on the photos both cover. A slider agrees when the median
 * difference is within its stated uncertainty, from at least 5 pairs.
 */
export function crossCheck(both: readonly { catalogue: Partial<FitRecipe>; pixels: FitRecipe }[]): CrossCheck[] {
  return FIT_KEYS.map((key) => {
    const rule = LR_RULES.find((r) => r.key === key);
    const diffs = both.filter((b) => b.catalogue[key] !== undefined).map((b) => (b.catalogue[key] as number) - b.pixels[key]);
    const bias = Math.round(median(diffs) * 100) / 100;
    const tolerance = rule?.uncertainty ?? 0.1;
    return { key, pairs: diffs.length, bias, agrees: diffs.length >= 5 && Math.abs(bias) <= tolerance };
  });
}

/**
 * One photo's recipe: the catalogue's value for sliders whose cross-check agreed, the pixel fit for the rest (and for
 * any slider the catalogue does not hold). Without a pixel fit, only agreeing catalogue values are used and the rest
 * stay neutral.
 */
export function preferCatalogue(catalogue: Partial<FitRecipe>, pixels: FitRecipe | null, checks: readonly CrossCheck[]): FitRecipe {
  const out = { ...(pixels ?? NEUTRAL_RECIPE) };
  for (const check of checks) {
    const v = catalogue[check.key];
    if (check.agrees && v !== undefined) out[check.key] = v;
  }
  return out;
}
