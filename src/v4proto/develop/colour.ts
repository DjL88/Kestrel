/**
 * Colour maths for V4: sRGB transfer, OKLab, colour names, and white-balance gains. Pure, no DOM.
 * Working space is linear light with sRGB / Rec.709 primaries, D65 white.
 */

export const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** 16-bit sRGB to linear, by table. */
let lut16: Float32Array | null = null;
export function srgb16ToLinear(): Float32Array {
  if (lut16) return lut16;
  lut16 = new Float32Array(65536);
  for (let i = 0; i < 65536; i += 1) {
    const c = i / 65535;
    lut16[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut16;
}

/** Linear 0..1 to sRGB-encoded 0..1. */
export function linearToSrgb(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

/** A fast table for encoding linear 0..1 to 8 or 16 bits (4096 steps, linear interpolation). */
const ENC_STEPS = 4096;
const ENC = new Float32Array(ENC_STEPS + 1);
for (let i = 0; i <= ENC_STEPS; i += 1) ENC[i] = linearToSrgb(i / ENC_STEPS);
export function encode(v: number): number {
  if (!(v > 0)) return 0;
  if (v >= 1) return 1;
  const x = v * ENC_STEPS, i = x | 0, f = x - i;
  return ENC[i] + (ENC[i + 1] - ENC[i]) * f;
}

/** Rec.709 luminance of linear RGB. */
export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Linear RGB to OKLab. */
export function linearToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab to linear RGB (may be out of gamut). */
export function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** sRGB 8-bit to OKLab. */
export const srgbToOklab = (r: number, g: number, b: number) => linearToOklab(SRGB_TO_LINEAR[r | 0], SRGB_TO_LINEAR[g | 0], SRGB_TO_LINEAR[b | 0]);

export type ColourName = 'red' | 'orange' | 'brown' | 'yellow' | 'yellow-green' | 'green' | 'teal' | 'blue' | 'purple' | 'pink';

/** A plain colour name for an OKLab colour, or null when it is near grey (no meaningful hue). */
export function colourName(L: number, a: number, b: number): ColourName | null {
  const chroma = Math.hypot(a, b);
  if (chroma < 0.03 || L < 0.12) return null;
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  if (hue < 20 || hue >= 345) return L > 0.72 && chroma < 0.12 ? 'pink' : 'red';
  if (hue < 70) return L < 0.55 ? 'brown' : 'orange';
  if (hue < 105) return L < 0.5 ? 'brown' : 'yellow';
  if (hue < 125) return 'yellow-green';
  if (hue < 165) return 'green';
  if (hue < 215) return 'teal';
  if (hue < 285) return 'blue';
  if (hue < 320) return 'purple';
  return 'pink';
}

/**
 * White-balance gains for the Temperature and Tint sliders, applied to linear RGB. Temperature moves along the
 * daylight blue-amber axis, tint along green-magenta; both keep luminance unchanged so exposure does not move.
 */
export function whiteBalanceGains(temperature: number, tint: number): [number, number, number] {
  const t = temperature * 0.35, g = tint * 0.25;
  let r = Math.exp(t), gg = Math.exp(-g), b = Math.exp(-t);
  const y = luma(r, gg, b);
  r /= y; gg /= y; b /= y;
  return [r, gg, b];
}
