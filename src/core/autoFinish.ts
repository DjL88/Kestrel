import type { PhotoEdit } from './photoEdits';
import { neutralBalance } from './neutralWhite';

/**
 * The small, correct edit a basic editor makes on a photo that is already about right (InFlight V3 Auto, item 2 of the
 * edit plan): black and white points, gentle contrast on a flat frame, a little highlight compression where bright
 * detail is crowding white, and a colour cast taken out only when a confident neutral patch shows it. Every step runs
 * only when its measurement is clearly past a threshold, so a frame that really is right is left alone. Pure maths on
 * an 8-bit analysis copy, no model.
 */

export interface FinishMeasures {
  /** Encoded luminance (0..1) at the 0.5th, 5th, 50th, 95th and 99.5th percentiles. */
  pLow: number; p5: number; p50: number; p95: number; pHigh: number;
  /** Share of pixels with any channel at 250 or more (blown, or blown in one colour). */
  clipped: number;
  /** Share of pixels with encoded luminance from 0.88 up to (not including) clipping. */
  nearWhite: number;
  /** The neutral patch: its share of the frame and its colour (linear RGB, green = 1), or null when none is confident. */
  neutral: { share: number; rgb: [number, number, number]; spread: number } | null;
}

export interface FinishResult { edit: Partial<PhotoEdit>; measures: FinishMeasures; castCorrected: boolean }

const LIN = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const encode = (l: number) => (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Slider values are kept to steps of 0.05, as the Fine-tune sliders move. */
const step = (v: number) => Math.round(v * 20) / 20;

/** The darkest tones lifted off black by more than this (encoded) get a black point. */
const BLACK_GAP = 0.07;
/** The brightest tones this far below white (encoded) get a white point. */
const WHITE_GAP = 0.9;
/** A p5–p95 spread under this (encoded) is a flat frame. */
const FLAT_SPREAD = 0.5;
const MAX_CONTRAST = 0.3;
/** Near-white detail (encoded 0.88 to clipping) over this share, with little truly clipped, gets highlights pulled in. */
const CROWDED_WHITE = 0.15;
/** A neutral patch must cover this share of the frame, and its colour must be this even (std of log ratios). */
const NEUTRAL_MIN_SHARE = 0.03;
const NEUTRAL_MAX_SPREAD = 0.05;
/** Casts smaller than this (log ratio) are left; corrections are capped (engine steps: 0.08 warmth, 0.12 tint each). */
const MIN_CAST = 0.015;
/** Warm light (golden hour, tungsten on purpose) is cooled at most 0.3 steps; a cool cast is warmed up to 1 step (8 %, the V3 Warmth slider's end). */
const MAX_COOLING = 0.3;
const MAX_WARMING = 1;
const MAX_TINT = 0.5;

export function measureFinish(pixels: Uint8ClampedArray, width: number, height: number): FinishMeasures {
  const n = width * height;
  const hist = new Float64Array(1024);
  let clipped = 0, nearWhite = 0;
  // Neutral candidates: bright, unclipped, within about 25 % of grey in each ratio.
  const cand: number[] = [];
  for (let p = 0; p < n; p += 1) {
    const i = p * 4, r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const lr = LIN[r], lg = LIN[g], lb = LIN[b];
    const e = encode(0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
    hist[Math.min(1023, Math.round(e * 1023))] += 1;
    if (r >= 250 || g >= 250 || b >= 250) clipped += 1;
    else if (e >= 0.88) nearWhite += 1;
    if (r < 245 && g < 245 && b < 245 && e >= 0.45 && e <= 0.95 && lg > 0) {
      const rg = Math.log(lr / lg), bg = Math.log(lb / lg);
      if (Math.abs(rg) < 0.22 && Math.abs(bg) < 0.22) cand.push(e, rg, bg);
    }
  }
  const pct = (q: number) => { let acc = 0; for (let k = 0; k < 1024; k += 1) { acc += hist[k]; if (acc >= q * n) return k / 1023; } return 1; };
  // The brightest half of the candidates: a white card, a cloud or a wall, not mid-grey clutter.
  let neutral: FinishMeasures['neutral'] = null;
  const count = cand.length / 3;
  if (count >= NEUTRAL_MIN_SHARE * n * 2) {
    const lum = new Float32Array(count);
    for (let k = 0; k < count; k += 1) lum[k] = cand[k * 3];
    const sorted = Float32Array.from(lum).sort();
    const cut = sorted[Math.floor(count / 2)];
    let s1 = 0, s2 = 0, q1 = 0, q2 = 0, m = 0;
    for (let k = 0; k < count; k += 1) {
      if (lum[k] < cut) continue;
      const rg = cand[k * 3 + 1], bg = cand[k * 3 + 2];
      s1 += rg; s2 += bg; q1 += rg * rg; q2 += bg * bg; m += 1;
    }
    const mr = s1 / m, mb = s2 / m;
    const spread = Math.sqrt(Math.max(0, q1 / m - mr * mr) + Math.max(0, q2 / m - mb * mb));
    if (m >= NEUTRAL_MIN_SHARE * n && spread <= NEUTRAL_MAX_SPREAD) neutral = { share: m / n, rgb: [Math.exp(mr), 1, Math.exp(mb)], spread };
  }
  return { pLow: pct(0.005), p5: pct(0.05), p50: pct(0.5), p95: pct(0.95), pHigh: pct(0.995), clipped: clipped / n, nearWhite: nearWhite / n, neutral };
}

/**
 * The minimal correct edit for a frame that is already about right. `lowKey` frames (dark on purpose) never get a
 * white point or contrast. Values are in the recipe's own slider units.
 */
export function finishEdit(pixels: Uint8ClampedArray, width: number, height: number, options: { lowKey?: boolean } = {}): FinishResult {
  const m = measureFinish(pixels, width, height);
  const edit: Partial<PhotoEdit> = {};
  // Black point: blackPoint (linear) = -blacks × 0.02. Put the darkest 0.5 % most of the way down to black.
  // Only when there is real tonal range above it: a flat or dark frame is not given a black point.
  if (m.pLow > BLACK_GAP && m.p50 - m.pLow > 0.08 && m.p95 - m.pLow > 0.25) {
    const blacks = -step(clamp((0.7 * toLinear(m.pLow)) / 0.02, 0, 1));
    if (blacks < 0) edit.blacks = blacks;
  }
  // White point: whitePoint (linear) = 1 - whites × 0.08. Bring the brightest 0.5 % up towards white, never past it.
  if (!options.lowKey && m.pHigh < WHITE_GAP && m.clipped < 0.002) {
    const target = toLinear(m.pHigh) / toLinear(0.96);
    const whites = step(clamp((1 - target) / 0.08, 0, 1));
    if (whites > 0) edit.whites = whites;
  }
  // Gentle contrast on a flat frame only.
  const spread = m.p95 - m.p5;
  if (!options.lowKey && spread < FLAT_SPREAD) {
    const contrast = step(clamp((FLAT_SPREAD + 0.1 - spread) * 1.5, 0, MAX_CONTRAST));
    if (contrast > 0) edit.contrast = contrast;
  }
  // Bright detail crowding white (not already blown): pull the highlights in a little. A sky that is already clipped
  // is left alone, because darkening it only turns blown white grey.
  if (m.nearWhite >= CROWDED_WHITE && m.clipped < 0.02 && !edit.whites) {
    edit.highlights = m.nearWhite >= 0.3 ? -0.6 : -0.4;
  }
  // A colour cast, only from a confident neutral patch, corrected within small limits (warm light is cooled less).
  let castCorrected = false;
  if (m.neutral) {
    const [r, , b] = m.neutral.rgb;
    if (Math.abs(Math.log(r)) >= MIN_CAST || Math.abs(Math.log(b)) >= MIN_CAST) {
      const balance = neutralBalance(m.neutral.rgb);
      const warmth = step(clamp(balance.warmth, -MAX_COOLING, MAX_WARMING));
      const tint = step(clamp(balance.tint, -MAX_TINT, MAX_TINT));
      if (warmth) edit.warmth = warmth;
      if (tint) edit.tint = tint;
      castCorrected = !!(warmth || tint);
    }
  }
  return { edit, measures: m, castCorrected };
}

// ------------------------------------------------------------------ mood

export interface MoodReading {
  /** True when the frame is dark on purpose (a storm sky over a well-lit subject, or the photographer's own minus EV). */
  moody: boolean;
  /** Share of the top 40 % of the frame that is smooth, dull and dark-to-mid grey: an overcast or storm sky. */
  darkSky: number;
  /** Mean encoded luminance of that sky, 0..1. */
  skyLevel: number;
  /** How much brighter the frame's brightest 0.3 % is than the sky, encoded 0..1. */
  subjectLead: number;
  /** Why, in one short phrase, for tests and reports (not shown to people). */
  cue: 'storm-sky' | 'minus-ev' | null;
}

/** Darker than this (encoded) is a black backdrop, not a sky. */
const STORM_SKY_MIN = 0.3;
/** A dark-sky share at or above this counts as a big storm or overcast sky. */
const STORM_SKY_SHARE = 0.55;
/** The sky is darker than this (encoded): a bright overcast sky is not moody. */
const STORM_SKY_MAX = 0.55;
/** The subject must stand this far above the sky: it is lit and exposed for, the sky is dark because the scene is. */
const SUBJECT_LEAD = 0.12;

/**
 * Is this frame dark on purpose? Classical cues only, on the 8-bit analysis copy (no model):
 *  - a large, smooth, low-colour, dark-to-mid sky across the top of the frame (a storm or heavy overcast), AND a subject
 *    (or, with no trusted subject, the brightest part of the frame) clearly brighter than that sky;
 *  - or the photographer dialled in negative exposure compensation (`exposureBiasEv` ≤ -0.3) on a frame with a dark sky.
 * When it is, Auto keeps the frame's own brightness and lifts the subject locally instead (autoDevelop.ts). A frame that
 * is simply underexposed all over (no subject brighter than its sky) is not moody and is still lifted.
 */
export function readMood(pixels: Uint8ClampedArray, width: number, height: number, subject: Float32Array | null, exposureBiasEv = 0): MoodReading {
  const n = width * height;
  const lum = new Float32Array(n);
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    lum[p] = encode(0.2126 * LIN[pixels[i]] + 0.7152 * LIN[pixels[i + 1]] + 0.0722 * LIN[pixels[i + 2]]);
  }
  const skyRows = Math.max(1, Math.floor(height * 0.4));
  let sky = 0, skySum = 0, top = 0;
  for (let y = 1; y < skyRows; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x, i = p * 4;
    if (subject && subject[p] > 0.3) continue;
    top += 1;
    const e = lum[p];
    const hi = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]), lo = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
    // Grey or blue-grey, never green: out-of-focus foliage is smooth and dark too, but it is not a sky.
    const dull = hi > 0 && (hi - lo) / hi < 0.18 && pixels[i + 1] <= Math.max(pixels[i], pixels[i + 2]) * 1.02;
    const smooth = Math.abs(lum[p + 1] - lum[p - 1]) + Math.abs(lum[p + width] - lum[p - width]) < 0.04;
    if (dull && smooth && e >= STORM_SKY_MIN && e <= STORM_SKY_MAX) { sky += 1; skySum += e; }
  }
  const darkSky = top ? sky / top : 0;
  const skyLevel = sky ? skySum / sky : 0;
  // Something in the frame is lit and exposed for: the brightest 0.3 % (a lit bird is small; a trusted subject mask can
  // be the dark perch it sits on, so the frame's own highlights are read, not the mask).
  const sorted = Float32Array.from(lum).sort();
  const lead = sorted[Math.floor(n * 0.9995)] - skyLevel;
  const stormSky = darkSky >= STORM_SKY_SHARE && skyLevel > 0 && lead >= SUBJECT_LEAD;
  const minusEv = exposureBiasEv <= -0.3 && darkSky >= 0.3;
  return { moody: stormSky || minusEv, darkSky, skyLevel, subjectLead: lead, cue: stormSky ? 'storm-sky' : minusEv ? 'minus-ev' : null };
}
