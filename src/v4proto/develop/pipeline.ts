/**
 * The V4 develop pipeline: one recipe in, one picture out, the same maths for the screen and the export.
 *
 * Order (scene-referred, linear light until the display transform):
 *   1. crop
 *   2. white balance and exposure (and the subject's own exposure, through a feathered mask)
 *   3. noise reduction: luminance (edge-preserving) and colour (chroma smoothed, guided by luminance)
 *   4. local tone in log luminance: a halo-free base layer (fast guided filter) carries Highlights, Shadows and
 *      Dehaze; the detail above it carries Clarity (mid scale) and Texture (fine scale). Colour ratios are kept.
 *   5. display transform: Blacks and Whites, a filmic shoulder applied to max(R,G,B) so hues never skew as they
 *      brighten, gentle desaturation into white, then Contrast as an S-curve around mid-grey
 *   6. colour: Vibrance (protects already-strong colours and skin) and Saturation, in OKLab
 *   7. output sharpening on luminance, masked to edges so smooth skies and noise are not sharpened
 * Pure maths: no DOM, no model, no generated pixels.
 */
import { encode, luma, whiteBalanceGains } from './colour';
import { boxBlur, downscale, fastGuided, gaussianish, guidedFilter, upscale } from './filters';
import type { Box, Recipe } from '../engine/types';

/** Linear-light RGB, interleaved, values ≥ 0 (may exceed 1 for scene highlights). */
export interface LinearImage { width: number; height: number; data: Float32Array }

/** Display-referred RGB, interleaved, linear light 0..1 (encode with `encode` for files and screens). */
export type DisplayImage = LinearImage;

const MID_GREY = 0.18;
const LOG_EPS = 1 / 4096;

export function cropImage(image: LinearImage, crop: Box | null): LinearImage {
  if (!crop) return image;
  const x0 = Math.max(0, Math.floor(crop.x * image.width)), y0 = Math.max(0, Math.floor(crop.y * image.height));
  const w = Math.max(1, Math.min(image.width - x0, Math.round(crop.w * image.width)));
  const h = Math.max(1, Math.min(image.height - y0, Math.round(crop.h * image.height)));
  const data = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y += 1) data.set(image.data.subarray(((y0 + y) * image.width + x0) * 3, ((y0 + y) * image.width + x0 + w) * 3), y * w * 3);
  return { width: w, height: h, data };
}

/** A feathered subject mask (0..1 per pixel) from a box, for the subject's own exposure and texture. */
export function boxMask(box: Box, width: number, height: number): Float32Array {
  const mask = new Float32Array(width * height);
  const cx = (box.x + box.w / 2) * width, cy = (box.y + box.h / 2) * height;
  const rx = Math.max(2, (box.w / 2) * width * 1.1), ry = Math.max(2, (box.h / 2) * height * 1.1);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
    mask[y * width + x] = d <= 0.75 ? 1 : d >= 1.15 ? 0 : 1 - (d - 0.75) / 0.4;
  }
  return mask;
}

const KNEE = 0.6;
const SHOULDER_K = 2.2;
/** The scene value that reaches display white with Whites at 0. */
export const WHITE_POINT = 3.2;

/** Filmic shoulder: linear below the knee, then rolls smoothly to 1 at the white point. */
function shoulder(x: number, white: number): number {
  if (x <= KNEE) return x;
  const t = (x - KNEE) / Math.max(1e-4, white - KNEE);
  return KNEE + (1 - KNEE) * ((1 - Math.exp(-SHOULDER_K * t)) / (1 - Math.exp(-SHOULDER_K)));
}

function unshoulder(y: number, white: number): number {
  if (y <= KNEE) return y;
  const u = Math.min(0.999999, ((y - KNEE) / (1 - KNEE)) * (1 - Math.exp(-SHOULDER_K)));
  return KNEE + (-Math.log(1 - u) / SHOULDER_K) * (white - KNEE);
}

/**
 * A JPEG, PNG or developed RAW is already display-referred: its highlights were rolled off once. Undo our own shoulder
 * on max(R,G,B) so the picture becomes scene-like again and the neutral recipe gives back exactly the original, while
 * Exposure and Highlights can still pull detail out of the top end smoothly.
 */
export function expandDisplay(image: LinearImage): LinearImage {
  const d = image.data;
  for (let i = 0; i < d.length; i += 3) {
    const norm = Math.max(d[i], d[i + 1], d[i + 2]);
    if (norm <= KNEE) continue;
    const k = unshoulder(Math.min(1, norm), WHITE_POINT) / norm;
    d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
  }
  return image;
}

export function render(input: LinearImage, recipe: Recipe, subjectBox: Box | null): DisplayImage {
  const image = cropImage(input, recipe.crop);
  const { width, height } = image;
  const n = width * height;
  const s = recipe.sliders;
  const src = image.data;
  const longEdge = Math.max(width, height);

  // 2. white balance and exposure
  const [gr, gg, gb] = whiteBalanceGains(s.temperature, s.tint);
  const gain = 2 ** s.exposure;
  const subject = recipe.subject && subjectBox ? recipe.subject : null;
  const mask = subject && subjectBox ? boxMask(cropBox(subjectBox, recipe.crop), width, height) : null;
  const rgb = new Float32Array(n * 3);
  const Y = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const local = mask && subject ? 2 ** (subject.exposure * mask[i]) : 1;
    const r = src[i * 3] * gr * gain * local, g = src[i * 3 + 1] * gg * gain * local, b = src[i * 3 + 2] * gb * gain * local;
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
    Y[i] = luma(r, g, b);
  }

  // 3. noise reduction. Luminance is smoothed on sqrt(Y) (which evens out photon noise across tones) with an
  // edge-preserving guided filter; colour noise is smoothed on the chroma ratios at half size, where it lives.
  if (s.noise > 0 || s.colourNoise > 0) {
    let newY = Y;
    if (s.noise > 0) {
      const v = new Float32Array(n);
      for (let i = 0; i < n; i += 1) v[i] = Math.sqrt(Y[i]);
      const smoothV = guidedFilter(v, width, height, Math.max(2, Math.round(longEdge / 1000)), 0.0004 + 0.004 * s.noise * s.noise);
      const amount = Math.min(1, s.noise * 1.2);
      newY = new Float32Array(n);
      for (let i = 0; i < n; i += 1) { const q = v[i] + (smoothV[i] - v[i]) * amount; newY[i] = q * q; }
    }
    let crS: Float32Array | null = null, cbS: Float32Array | null = null;
    const cr = new Float32Array(n), cb = new Float32Array(n);
    for (let i = 0; i < n; i += 1) { const y = Y[i] + LOG_EPS; cr[i] = rgb[i * 3] / y; cb[i] = rgb[i * 3 + 2] / y; }
    if (s.colourNoise > 0) {
      const radius = Math.max(1, Math.round((longEdge / 1200) * (1 + 3 * s.colourNoise)));
      const half = (c: Float32Array) => {
        const small = downscale(c, width, height, 2);
        return upscale(guidedFilter(small.data, small.width, small.height, radius, 0.02), small.width, small.height, width, height);
      };
      crS = half(cr); cbS = half(cb);
    }
    for (let i = 0; i < n; i += 1) {
      const y = Math.max(0, newY[i]);
      const rr = (crS ? cr[i] + (crS[i] - cr[i]) * s.colourNoise : cr[i]) * (y + LOG_EPS);
      const bb = (cbS ? cb[i] + (cbS[i] - cb[i]) * s.colourNoise : cb[i]) * (y + LOG_EPS);
      const gNew = (y - 0.2126 * rr - 0.0722 * bb) / 0.7152;
      rgb[i * 3] = Math.max(0, rr); rgb[i * 3 + 1] = Math.max(0, gNew); rgb[i * 3 + 2] = Math.max(0, bb);
      Y[i] = y;
    }
  }

  // 4. local tone in log luminance
  const needsLocal = s.highlights !== 0 || s.shadows !== 0 || s.clarity !== 0 || s.texture !== 0 || s.dehaze !== 0 || (subject?.texture ?? 0) !== 0;
  if (needsLocal) {
    const L = new Float32Array(n);
    for (let i = 0; i < n; i += 1) L[i] = Math.log2(Y[i] + LOG_EPS);
    const base = fastGuided(L, width, height, Math.max(8, Math.round(longEdge * 0.03)), 0.6);
    const mid = s.clarity !== 0 ? fastGuided(L, width, height, Math.max(4, Math.round(longEdge * 0.008)), 0.15) : null;
    const fine = s.texture !== 0 || (subject?.texture ?? 0) !== 0 ? gaussianish(L, width, height, Math.max(1, longEdge / 900)) : null;
    const grey = Math.log2(MID_GREY);
    let baseMean = 0;
    if (s.dehaze !== 0) { for (let i = 0; i < n; i += 1) baseMean += base[i]; baseMean /= n; }
    for (let i = 0; i < n; i += 1) {
      const b = base[i];
      // Highlights act above mid-grey, Shadows below it; both fade in smoothly over about two stops.
      const above = smooth01((b - grey) / 2.5), below = smooth01((grey - b) / 3);
      let nb = b + s.shadows * 1.4 * below + s.highlights * 1.2 * above;
      if (s.dehaze !== 0) nb = baseMean + (nb - baseMean) * (1 + 0.35 * s.dehaze) - 0.25 * s.dehaze * smooth01((b - grey) / 2);
      let detail = L[i] - b;
      if (mid) {
        // Clarity: mid-scale contrast, strongest in the mid-tones.
        const midDetail = mid[i] - b;
        const w = 1 - Math.min(1, Math.abs(b - grey) / 4);
        detail += midDetail * s.clarity * 0.9 * w;
      }
      if (fine) {
        const amount = s.texture + (subject && mask ? subject.texture * mask[i] : 0);
        detail += (L[i] - fine[i]) * amount * 0.8;
      }
      const ratio = 2 ** (nb + detail - L[i]);
      rgb[i * 3] *= ratio; rgb[i * 3 + 1] *= ratio; rgb[i * 3 + 2] *= ratio;
    }
  }

  // 5. display transform
  const white = WHITE_POINT * 2 ** (-0.8 * s.whites); // scene value that reaches display white
  const blackLift = s.blacks > 0 ? s.blacks * 0.02 : 0;
  const blackCut = s.blacks < 0 ? -s.blacks * 0.012 : 0;
  const out = new Float32Array(n * 3);
  const pivot = 0.46; // mid-grey in display encoding
  const c = s.contrast;
  for (let i = 0; i < n; i += 1) {
    let r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    if (blackCut > 0) { r = Math.max(0, r - blackCut) / (1 - blackCut); g = Math.max(0, g - blackCut) / (1 - blackCut); b = Math.max(0, b - blackCut) / (1 - blackCut); }
    const norm = Math.max(r, g, b);
    if (norm <= 0) { out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = blackLift; continue; }
    const mapped = shoulder(norm, white);
    const k = mapped / norm;
    r *= k; g *= k; b *= k;
    // Desaturate gently into white so very bright colours do not look painted.
    const y = luma(r, g, b);
    // Only light pushed past the original white point is eased towards white, so the neutral recipe changes nothing.
    const toWhite = smooth01(norm / white - 1) * 0.7;
    r += (y - r) * toWhite; g += (y - g) * toWhite; b += (y - b) * toWhite;
    // Contrast: S-curve on the encoded value of luminance, applied as a ratio.
    if (c !== 0 || blackLift > 0) {
      const e = encode(y);
      let e2 = e;
      if (c !== 0) {
        const t = e - pivot;
        const curved = pivot + t * (1 + 0.9 * c) - 0.9 * c * t * Math.abs(t) * (t > 0 ? 1 / (1 - pivot) : 1 / pivot) * 0.5;
        e2 = Math.min(1, Math.max(0, curved));
      }
      e2 = blackLift + e2 * (1 - blackLift);
      const lin = decodeEncoded(e2);
      const ratio = y > 1e-6 ? lin / y : 0;
      r *= ratio; g *= ratio; b *= ratio;
    }
    out[i * 3] = clamp01(r); out[i * 3 + 1] = clamp01(g); out[i * 3 + 2] = clamp01(b);
  }

  // 6. colour: scale each pixel's colour away from (or towards) its own luminance, so hue and brightness stay put.
  // Vibrance favours muted colours and gives warm, skin-like colours half; both stop at the edge of the gamut
  // instead of clipping one channel (which would shift the hue).
  if (s.vibrance !== 0 || s.saturation !== 0) {
    const sat = 1 + s.saturation * 0.8;
    for (let i = 0; i < n; i += 1) {
      const r = out[i * 3], g = out[i * 3 + 1], b = out[i * 3 + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (max - min < 1e-5) continue;
      const y = luma(r, g, b);
      const chroma = (max - min) / Math.max(1e-5, max);
      const skin = r > g && g > b && (g - b) > 0.25 * (r - b) ? 0.5 : 1;
      let scale = sat * (1 + s.vibrance * 0.9 * skin * Math.max(0, 1 - chroma / 0.7));
      if (scale > 1) {
        // Largest scale that keeps every channel inside 0..1.
        for (const c of [r, g, b]) {
          if (c > y) scale = Math.min(scale, (1 - y) / (c - y));
          else if (c < y) scale = Math.min(scale, y / (y - c));
        }
        scale = Math.max(1, scale);
      }
      out[i * 3] = clamp01(y + (r - y) * scale); out[i * 3 + 1] = clamp01(y + (g - y) * scale); out[i * 3 + 2] = clamp01(y + (b - y) * scale);
    }
  }

  // 7. output sharpening on luminance, masked to edges
  if (s.sharpen > 0) {
    const e = new Float32Array(n);
    for (let i = 0; i < n; i += 1) e[i] = encode(luma(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]));
    const radius = Math.max(1, longEdge / 2400);
    const blurred = gaussianish(e, width, height, radius);
    const diff = new Float32Array(n);
    for (let i = 0; i < n; i += 1) diff[i] = Math.abs(e[i] - blurred[i]);
    const edge = boxBlur(diff, width, height, 2);
    for (let i = 0; i < n; i += 1) {
      const strength = s.sharpen * 1.6 * smooth01((edge[i] - 0.004) / 0.02);
      const target = Math.min(1, Math.max(0, e[i] + (e[i] - blurred[i]) * strength));
      const y = decodeEncoded(e[i]);
      const ratio = y > 1e-6 ? decodeEncoded(target) / y : 1;
      out[i * 3] = clamp01(out[i * 3] * ratio); out[i * 3 + 1] = clamp01(out[i * 3 + 1] * ratio); out[i * 3 + 2] = clamp01(out[i * 3 + 2] * ratio);
    }
  }
  return { width, height, data: out };
}

function cropBox(box: Box, crop: Box | null): Box {
  if (!crop) return box;
  return { x: (box.x - crop.x) / crop.w, y: (box.y - crop.y) / crop.h, w: box.w / crop.w, h: box.h / crop.h };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth01 = (t: number) => { const x = clamp01(t); return x * x * (3 - 2 * x); };
const DEC_STEPS = 4096;
const DEC = new Float32Array(DEC_STEPS + 1);
for (let i = 0; i <= DEC_STEPS; i += 1) { const e = i / DEC_STEPS; DEC[i] = e <= 0.04045 ? e / 12.92 : ((e + 0.055) / 1.055) ** 2.4; }
function decodeEncoded(e: number): number {
  if (!(e > 0)) return 0;
  if (e >= 1) return 1;
  const x = e * DEC_STEPS, i = x | 0;
  return DEC[i] + (DEC[i + 1] - DEC[i]) * (x - i);
}

/** Display image to 8-bit RGBA (for the screen and JPEG). */
export function toRgba8(image: DisplayImage): Uint8ClampedArray {
  const n = image.width * image.height;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i += 1) {
    out[i * 4] = Math.round(encode(image.data[i * 3]) * 255);
    out[i * 4 + 1] = Math.round(encode(image.data[i * 3 + 1]) * 255);
    out[i * 4 + 2] = Math.round(encode(image.data[i * 3 + 2]) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Display image to 16-bit RGB (for TIFF). */
export function toRgb16(image: DisplayImage): Uint16Array {
  const out = new Uint16Array(image.width * image.height * 3);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round(encode(image.data[i]) * 65535);
  return out;
}
