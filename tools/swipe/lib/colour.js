// Colour and tone variants, made in linear light on float RGB (no clamping until display, so every step is invertible).
// Order of steps: exposure, white balance (warmth and tint), highlights and shadows, contrast, saturation.
export const BOUNDS = {
  exposure: [-0.8, 0.8], // EV
  warmth: [-0.3, 0.3], // + is warmer: red up and blue down by 2^(w/2)
  tint: [-0.2, 0.2], // + is more magenta: green down by 2^(-tint)
  saturation: [0.6, 1.4], // 1 = unchanged
  contrast: [0.8, 1.25], // 1 = unchanged, around mid grey 0.18, hue kept
  highlights: [-0.5, 0.5], // EV at the bright end
  shadows: [-0.5, 0.5], // EV at the dark end
};
export const IDENTITY = { exposure: 0, warmth: 0, tint: 0, saturation: 1, contrast: 1, highlights: 0, shadows: 0 };
export const DIMENSIONS = Object.keys(BOUNDS);
const MID = 0.18;
const LUMA = [0.2126, 0.7152, 0.0722];

export function clampParams(p) {
  const out = { ...IDENTITY };
  for (const k of DIMENSIONS) {
    const v = Number.isFinite(p?.[k]) ? p[k] : IDENTITY[k];
    out[k] = Math.min(BOUNDS[k][1], Math.max(BOUNDS[k][0], v));
  }
  return out;
}

export function withinBounds(p) {
  return DIMENSIONS.every((k) => Number.isFinite(p[k]) && p[k] >= BOUNDS[k][0] - 1e-9 && p[k] <= BOUNDS[k][1] + 1e-9);
}

export function isIdentity(p) {
  return DIMENSIONS.every((k) => Math.abs((p[k] ?? IDENTITY[k]) - IDENTITY[k]) < 1e-9);
}

export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

const luma = (r, g, b) => LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
// Smooth weights: shadows act on the dark end, highlights on the bright end.
const wShadow = (y) => 1 / (1 + (y / MID) ** 2);
const wHigh = (y) => (y / (y + MID)) ** 2;
// Luminance curve for highlights and shadows. Monotonic for the bounds above (so it can be inverted).
const toneY = (y, p) => y * 2 ** (p.shadows * wShadow(y) + p.highlights * wHigh(y));

function invertToneY(target, p) {
  if (target <= 0) return target;
  let lo = target / 2.01;
  let hi = target * 2.01;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (toneY(mid, p) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function applyPixel(rgb, params, out = [0, 0, 0]) {
  const p = params;
  const e = 2 ** p.exposure;
  let r = rgb[0] * e * 2 ** (p.warmth / 2);
  let g = rgb[1] * e * 2 ** -p.tint;
  let b = rgb[2] * e * 2 ** (-p.warmth / 2);
  let y = luma(r, g, b);
  if (y > 0 && (p.shadows !== 0 || p.highlights !== 0)) {
    const k = toneY(y, p) / y;
    r *= k; g *= k; b *= k;
    y *= k;
  }
  if (y > 0 && p.contrast !== 1) {
    const k = (y / MID) ** (p.contrast - 1);
    r *= k; g *= k; b *= k;
    y *= k;
  }
  out[0] = y + p.saturation * (r - y);
  out[1] = y + p.saturation * (g - y);
  out[2] = y + p.saturation * (b - y);
  return out;
}

export function invertPixel(rgb, params, out = [0, 0, 0]) {
  const p = params;
  const y = luma(rgb[0], rgb[1], rgb[2]);
  let r = y + (rgb[0] - y) / p.saturation;
  let g = y + (rgb[1] - y) / p.saturation;
  let b = y + (rgb[2] - y) / p.saturation;
  let yc = y;
  if (yc > 0 && p.contrast !== 1) {
    const yPre = MID * (yc / MID) ** (1 / p.contrast);
    const k = yPre / yc;
    r *= k; g *= k; b *= k;
    yc = yPre;
  }
  if (yc > 0 && (p.shadows !== 0 || p.highlights !== 0)) {
    const k = invertToneY(yc, p) / yc;
    r *= k; g *= k; b *= k;
  }
  const e = 2 ** p.exposure;
  out[0] = r / (e * 2 ** (p.warmth / 2));
  out[1] = g / (e * 2 ** -p.tint);
  out[2] = b / (e * 2 ** (-p.warmth / 2));
  return out;
}

// Whole image: linear float RGB (3 numbers per pixel) in, linear float RGB out. Input is left alone.
export function applyImage(linear, params) {
  const out = new Float32Array(linear.length);
  const px = [0, 0, 0];
  const res = [0, 0, 0];
  for (let i = 0; i < linear.length; i += 3) {
    px[0] = linear[i]; px[1] = linear[i + 1]; px[2] = linear[i + 2];
    applyPixel(px, params, res);
    out[i] = res[0]; out[i + 1] = res[1]; out[i + 2] = res[2];
  }
  return out;
}

const SRGB_LUT = new Float32Array(256).map((_, i) => srgbToLinear(i / 255));
const ENC_SIZE = 4096;
const ENC_LUT = new Uint8ClampedArray(ENC_SIZE + 1).map((_, i) => Math.round(linearToSrgb(i / ENC_SIZE) * 255));

export function rgbaToLinear(rgba) {
  const n = rgba.length / 4;
  const out = new Float32Array(n * 3);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i * 3] = SRGB_LUT[rgba[j]]; out[i * 3 + 1] = SRGB_LUT[rgba[j + 1]]; out[i * 3 + 2] = SRGB_LUT[rgba[j + 2]];
  }
  return out;
}

export function linearToRgba(linear, rgba) {
  const n = linear.length / 3;
  const out = rgba || new Uint8ClampedArray(n * 4);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    for (let c = 0; c < 3; c++) {
      const v = linear[i * 3 + c];
      out[j + c] = ENC_LUT[Math.round(Math.min(1, Math.max(0, v)) * ENC_SIZE)];
    }
    out[j + 3] = 255;
  }
  return out;
}

export const variantKey = (p) => {
  if (isIdentity(p)) return 'orig';
  return DIMENSIONS.filter((k) => Math.abs(p[k] - IDENTITY[k]) > 1e-9)
    .map((k) => `${k}=${(+p[k].toFixed(3)).toString()}`).join(',');
};

// The direction word used for conditions: 'exposure+' or 'warmth-' for the biggest move, else 'original'.
export function primaryCondition(p) {
  let best = null;
  let bestSize = 0;
  for (const k of DIMENSIONS) {
    const mid = IDENTITY[k];
    const span = p[k] > mid ? BOUNDS[k][1] - mid : mid - BOUNDS[k][0];
    const size = Math.abs(p[k] - mid) / span;
    if (size > bestSize + 1e-9) { best = k; bestSize = size; }
  }
  if (!best) return 'original';
  return best + (p[best] > IDENTITY[best] ? '+' : '-');
}

// Random plausible variants: each moves one main dimension (never repeated across the set) by 35 to 70 percent of its
// bound, and about 35 percent of the time a second, smaller move on a different dimension.
export function makeVariants(rand, count = 3) {
  const order = DIMENSIONS.slice();
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const mains = order.slice(0, count);
  return mains.map((main, idx) => {
    const p = { ...IDENTITY };
    const move = (k, frac) => {
      const sign = rand() < 0.5 ? -1 : 1;
      const span = sign > 0 ? BOUNDS[k][1] - IDENTITY[k] : IDENTITY[k] - BOUNDS[k][0];
      p[k] = IDENTITY[k] + sign * span * frac;
    };
    move(main, 0.35 + rand() * 0.35);
    if (rand() < 0.35) {
      const others = order.slice(count).concat(mains.filter((_, i) => i !== idx));
      move(others[Math.floor(rand() * others.length)], 0.15 + rand() * 0.2);
    }
    const params = clampParams(p);
    for (const k of DIMENSIONS) params[k] = +params[k].toFixed(3);
    return { key: variantKey(params), params };
  });
}

export const ORIGINAL = Object.freeze({ key: 'orig', params: Object.freeze({ ...IDENTITY }) });
