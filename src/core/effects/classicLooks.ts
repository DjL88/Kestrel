/**
 * Classic looks: Classic B&W (channel-mix presets), Film (tone curve plus monochromatic grain from a seeded hash, so an
 * export is reproducible), Soft glow (blurred highlights, screen blend) and Vignette (radial, follows the frame's aspect).
 * Creative edits, not corrections: the UI labels them as such.
 */
import {
  type EffectImage, type FrameWindow, LUMA_WEIGHTS as LUMA_WEIGHTSImport, MAX16 as MAX16Import, channelPlane as channelPlaneImport, clamp as clampImport, clamp16 as clamp16Import, grainNoise as grainNoiseImport, longEdge as longEdgeImport, lumaPlane as lumaPlaneImport, pctToPx as pctToPxImport, smoothstep as smoothstepImport, softBlur as softBlurImport, softBlurReach as softBlurReachImport, wholeFrame as wholeFrameImport,
} from './common';

// Local copies of imported helpers: some module loaders turn every imported name into a getter call, which is
// slow inside per-pixel loops.
const LUMA_WEIGHTS = LUMA_WEIGHTSImport, MAX16 = MAX16Import, channelPlane = channelPlaneImport, clamp = clampImport, clamp16 = clamp16Import, grainNoise = grainNoiseImport, longEdge = longEdgeImport, lumaPlane = lumaPlaneImport, pctToPx = pctToPxImport, smoothstep = smoothstepImport, softBlur = softBlurImport, softBlurReach = softBlurReachImport, wholeFrame = wholeFrameImport;

/** Channel-mix presets for black and white, like coloured filters on a monochrome film camera. Each sums to 1. */
export const BW_PRESETS = {
  neutral: [LUMA_WEIGHTS[0], LUMA_WEIGHTS[1], LUMA_WEIGHTS[2]],
  red: [0.6, 0.32, 0.08],
  orange: [0.45, 0.45, 0.1],
  yellow: [0.35, 0.55, 0.1],
  green: [0.18, 0.72, 0.1],
  blue: [0.12, 0.28, 0.6],
} as const satisfies Record<string, readonly [number, number, number]>;
export type BwPreset = keyof typeof BW_PRESETS;
export const isBwPreset = (v: unknown): v is BwPreset => typeof v === 'string' && Object.hasOwn(BW_PRESETS, v);

/** Grey value (0..65535) of one pixel with a channel mix. */
export function monoValue(r: number, g: number, b: number, preset: BwPreset): number {
  const m = BW_PRESETS[preset];
  return m[0] * r + m[1] * g + m[2] * b;
}

/** Gentle S-curve around mid-grey; amount -1..1 (0 is no change). Input and output 0..1. */
export function contrastCurve(x: number, amount: number): number {
  if (amount === 0) return x;
  const s = x * x * (3 - 2 * x); // smooth S through 0, 0.5, 1
  return clamp(x + amount * (s - x), 0, 1);
}

// --- Classic B&W ---------------------------------------------------------------------------------------------

export interface ClassicBwParams { preset: BwPreset; /** -100..100 */ contrast: number; /** 0..100, how far to black and white */ strength: number }
export const CLASSIC_BW_DEFAULTS: ClassicBwParams = { preset: 'neutral', contrast: 20, strength: 100 };

export function classicBw(image: EffectImage, params: ClassicBwParams): EffectImage {
  const out = new Uint16Array(image.data.length);
  const d = image.data;
  const c = params.contrast / 100, s = params.strength / 100;
  for (let i = 0; i < d.length; i += 3) {
    const grey = contrastCurve(monoValue(d[i], d[i + 1], d[i + 2], params.preset) / MAX16, c) * MAX16;
    out[i] = clamp16(d[i] + (grey - d[i]) * s);
    out[i + 1] = clamp16(d[i + 1] + (grey - d[i + 1]) * s);
    out[i + 2] = clamp16(d[i + 2] + (grey - d[i + 2]) * s);
  }
  return { width: image.width, height: image.height, data: out };
}

// --- Film ----------------------------------------------------------------------------------------------------

export interface FilmParams { /** 0..100: faded blacks, soft shoulder, slight warmth */ fade: number; /** 0..100 */ grain: number; /** grain size 0.5..4 */ grainSize: number; seed: number }
export const FILM_DEFAULTS: FilmParams = { fade: 40, grain: 35, grainSize: 1, seed: 1 };

/** Film tone curve: lifted blacks, a soft highlight shoulder and a mild S between. */
export function filmCurve(x: number, fade: number): number {
  const black = 0.07 * fade, white = 1 - 0.04 * fade;
  const s = contrastCurve(x, 0.35 * fade);
  return black + (white - black) * s;
}

export function film(image: EffectImage, params: FilmParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h, data: d } = image;
  const out = new Uint16Array(d.length);
  const fade = params.fade / 100;
  const amp = 0.05 * (params.grain / 100);
  // Film grain is a property of the frame: about 1/2500 of the long edge per grain, scaled by grainSize.
  const cell = Math.max(1, (longEdge(frame) / 2500) * params.grainSize);
  const warm = 0.012 * fade;
  // The tone curve as a table over every 16-bit level: exact, and much cheaper than evaluating it per channel.
  const curve = new Float32Array(MAX16 + 1);
  for (let v = 0; v <= MAX16; v += 1) curve[v] = filmCurve(v / MAX16, fade);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      const r = curve[d[i]], g = curve[d[i + 1]], b = curve[d[i + 2]];
      const lum = LUMA_WEIGHTS[0] * r + LUMA_WEIGHTS[1] * g + LUMA_WEIGHTS[2] * b;
      // Monochromatic grain, strongest in the midtones (real film shows little grain in deep shadow or paper white).
      const n = amp > 0 ? grainNoise(frame.x + x, frame.y + y, params.seed, cell) * amp * 4 * lum * (1 - lum) : 0;
      out[i] = clamp16((r + warm * lum + n) * MAX16);
      out[i + 1] = clamp16((g + n) * MAX16);
      out[i + 2] = clamp16((b - warm * lum + n) * MAX16);
    }
  }
  return { width: w, height: h, data: out };
}

// --- Soft glow -----------------------------------------------------------------------------------------------

export interface SoftGlowParams { /** 0..100 */ amount: number; /** blur radius, % of the long edge, 0.2..5 */ radius: number }
export const SOFT_GLOW_DEFAULTS: SoftGlowParams = { amount: 40, radius: 1.2 };
const GLOW_THRESHOLD = 0.55;

export const softGlowReach = (params: SoftGlowParams, frame: FrameWindow) => softBlurReach(pctToPx(params.radius, frame));

export function softGlow(image: EffectImage, params: SoftGlowParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h } = image;
  const luma = lumaPlane(image);
  const weight = new Float32Array(luma.length);
  for (let i = 0; i < luma.length; i += 1) weight[i] = smoothstep(GLOW_THRESHOLD, 1, luma[i]);
  const sigma = pctToPx(params.radius, frame);
  const amount = params.amount / 100;
  const out = new Uint16Array(image.data.length);
  for (let c = 0; c < 3; c += 1) {
    const plane = channelPlane(image, c);
    const bright = new Float32Array(plane.length);
    for (let i = 0; i < plane.length; i += 1) bright[i] = (plane[i] / MAX16) * weight[i];
    const glow = softBlur(bright, w, h, sigma);
    for (let i = 0, j = c; i < plane.length; i += 1, j += 3) {
      const base = plane[i] / MAX16;
      out[j] = clamp16((1 - (1 - base) * (1 - amount * glow[i])) * MAX16); // screen
    }
  }
  return { width: w, height: h, data: out };
}

// --- Vignette ------------------------------------------------------------------------------------------------

export interface VignetteParams { /** -100 (lighten) .. 100 (darken) */ amount: number; /** 0..100: where the falloff starts, from centre to corner */ midpoint: number }
export const VIGNETTE_DEFAULTS: VignetteParams = { amount: 35, midpoint: 45 };

/** Vignette factor at a frame position: 0 in the clear centre, 1 fully in the corners. Elliptical, so it follows the frame's aspect. */
export function vignetteWeight(px: number, py: number, frame: FrameWindow, midpoint: number): number {
  const u = (px + 0.5 - frame.fullWidth / 2) / (frame.fullWidth / 2);
  const v = (py + 0.5 - frame.fullHeight / 2) / (frame.fullHeight / 2);
  const r = Math.sqrt((u * u + v * v) / 2); // 1 at the corners
  const start = 0.2 + 0.6 * (midpoint / 100);
  return smoothstep(start, 1.05, r);
}

export function vignette(image: EffectImage, params: VignetteParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h, data: d } = image;
  const out = new Uint16Array(d.length);
  const amount = clamp(params.amount / 100, -1, 1);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const f = vignetteWeight(frame.x + x, frame.y + y, frame, params.midpoint) * amount;
      const i = (y * w + x) * 3;
      for (let c = 0; c < 3; c += 1) {
        const v = d[i + c];
        // Darken multiplies (keeps hue); lighten moves toward white by the same share.
        out[i + c] = clamp16(f >= 0 ? v * (1 - 0.75 * f) : v + (MAX16 - v) * (-0.6 * f));
      }
    }
  }
  return { width: w, height: h, data: out };
}
