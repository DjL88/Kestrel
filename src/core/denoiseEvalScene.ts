/**
 * Synthetic denoise test chart and sensor-noise simulator (validation harness for InFlight's own denoise).
 *
 * EVERYTHING HERE IS SYNTHETIC. The chart is drawn in code and the noise is a Poisson-Gaussian model, so the numbers
 * it produces say how a denoiser behaves on this chart under this model. They are not photographic truth and not a
 * claim about any camera. No file, network or model is involved; a seed makes every run identical.
 *
 * Sensor model (linear light, per sample): raw = (Poisson(signal * peak) + Normal(0, read)) / peak, where `peak` is the
 * electron count at full scale. A higher ISO means a smaller `peak` (less light per unit of output), so shot noise
 * grows as sqrt(signal / peak) and read noise as read / peak: the signal-dependent variance a real sensor has.
 */

/** Small deterministic generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(random: () => number): number {
  let u = 0;
  while (u === 0) u = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

export function poisson(lambda: number, random: () => number): number {
  if (lambda <= 0) return 0;
  if (lambda > 40) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * gaussian(random)));
  const limit = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k += 1; p *= random(); } while (p > limit);
  return k - 1;
}

/** Linear-light RGB, three floats per pixel (0 to 1). */
export interface LinearImage { width: number; height: number; data: Float32Array }

/** Named areas of the chart, one byte per pixel (1 = inside). */
export interface ChartMasks {
  /** Smooth sky and dark gradients: nothing here should change except noise going away. */
  flat: Uint8Array;
  flatBright: Uint8Array;
  flatDark: Uint8Array;
  /** Feather lines, fur, fabric and text: fine structure that has to survive. */
  detail: Uint8Array;
  /** Band either side of the hard step edge, with the side each pixel is on. */
  edgeBright: Uint8Array;
  edgeDark: Uint8Array;
  /** Contrast of the step edge in linear light. */
  edgeStep: number;
}

export interface Chart { image: LinearImage; masks: ChartMasks }

const smooth = (t: number) => t * t * (3 - 2 * t);

/** A 256 x 256 (or any multiple of 64) chart: sky and dark gradients, feather fan, fur and weave, glyphs, a hard step. */
export function makeChart(size = 256, seed = 7): Chart {
  if (!Number.isInteger(size) || size < 128 || size % 64) throw new RangeError('Chart size must be a multiple of 64, at least 128.');
  const w = size, h = size, half = size / 2, quarter = size / 4;
  const random = rng(seed);
  const data = new Float32Array(w * h * 3);
  const mask = () => new Uint8Array(w * h);
  const masks: ChartMasks = { flat: mask(), flatBright: mask(), flatDark: mask(), detail: mask(), edgeBright: mask(), edgeDark: mask(), edgeStep: 0.5 };
  const put = (x: number, y: number, r: number, g: number, b: number) => {
    const i = (y * w + x) * 3; data[i] = r; data[i + 1] = g; data[i + 2] = b;
  };
  // Top-left: bright sky gradient over a dark gradient (flat, smooth).
  for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
    const bright = y < quarter;
    const t = (bright ? y : y - quarter) / quarter;
    const v = bright ? 0.42 + 0.22 * t : 0.012 + 0.05 * t;
    put(x, y, v * 0.82, v * 0.93, v);
    masks.flat[y * w + x] = 1;
    (bright ? masks.flatBright : masks.flatDark)[y * w + x] = 1;
  }
  // Top-right: feather fan, thin barbs (about 1.3 px) on a mid-tone warm ground.
  const cx = half + half / 2, cy = half - 2;
  for (let y = 0; y < half; y++) for (let x = half; x < w; x++) put(x, y, 0.2, 0.17, 0.12);
  for (let k = -22; k <= 22; k++) {
    const angle = -Math.PI / 2 + k * 0.045, len = half - 6;
    for (let s = 6; s < len; s += 0.25) {
      const px = cx + Math.cos(angle) * s, py = cy + Math.sin(angle) * s;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = Math.round(px) + dx, y = Math.round(py) + dy;
        if (x < half || x >= w || y < 0 || y >= half) continue;
        const d = Math.hypot(x - px, y - py), cover = Math.max(0, 1 - Math.max(0, d - 0.35) / 1.0);
        const i = (y * w + x) * 3, tone = k % 2 ? 0.62 : 0.5;
        data[i] += (tone - data[i]) * cover * 0.7; data[i + 1] += (tone * 0.86 - data[i + 1]) * cover * 0.7; data[i + 2] += (tone * 0.62 - data[i + 2]) * cover * 0.7;
      }
    }
  }
  for (let y = 0; y < half; y++) for (let x = half; x < w; x++) masks.detail[y * w + x] = 1;
  // Bottom-left: fur (smoothed anisotropic random, mid-tone) over woven fabric (dark).
  const field = new Float32Array(half * half);
  for (let i = 0; i < field.length; i++) field[i] = random() - 0.5;
  const fur = new Float32Array(half * quarter);
  for (let y = 0; y < quarter; y++) for (let x = 0; x < half; x++) {
    let acc = 0, n = 0;
    for (let k = -4; k <= 4; k++) { const yy = Math.min(half - 1, Math.max(0, y + k)); acc += field[yy * half + x] * (1 - Math.abs(k) / 5); n += 1 - Math.abs(k) / 5; }
    fur[y * half + x] = acc / n * 3.2;
  }
  for (let y = 0; y < quarter; y++) for (let x = 0; x < half; x++) {
    const v = Math.min(0.9, Math.max(0.03, 0.3 + 0.55 * fur[y * half + x]));
    put(x, half + y, v * 1.05, v * 0.92, v * 0.75);
  }
  for (let y = quarter; y < half; y++) for (let x = 0; x < half; x++) {
    const warp = ((x >> 1) + (y >> 1)) & 1, thread = 0.05 + 0.035 * warp + 0.01 * Math.sin(x * 0.9);
    put(x, half + y, thread * 0.8, thread * 0.9, thread);
  }
  for (let y = half; y < h; y++) for (let x = 0; x < half; x++) masks.detail[y * w + x] = 1;
  // Bottom-right, upper half: dark glyph strokes on a light card.
  for (let y = half; y < half + quarter; y++) for (let x = half; x < w; x++) put(x, y, 0.62, 0.62, 0.6);
  for (let g = 0; g < 8; g++) {
    const gx = half + 8 + g * ((half - 16) / 8) | 0;
    for (let y = half + 8; y < half + quarter - 8; y++) for (let x = gx; x < gx + 2; x++) put(x, y, 0.03, 0.03, 0.03);
    const bar = g % 3 === 0 ? half + 8 : g % 3 === 1 ? half + quarter / 2 : half + quarter - 10;
    for (let y = bar; y < bar + 2; y++) for (let x = gx; x < Math.min(w - 4, gx + 9); x++) put(x, y, 0.03, 0.03, 0.03);
  }
  for (let y = half; y < half + quarter; y++) for (let x = half; x < w; x++) masks.detail[y * w + x] = 1;
  // Bottom-right, lower half: a hard vertical step, dark | bright, with the bands either side of it.
  const edgeX = half + quarter, dark = 0.06, light = 0.56;
  masks.edgeStep = light - dark;
  for (let y = half + quarter; y < h; y++) for (let x = half; x < w; x++) {
    const v = x < edgeX ? dark : light;
    put(x, y, v, v, v);
    if (x >= edgeX - 7 && x < edgeX - 2) masks.edgeDark[y * w + x] = 1;
    if (x >= edgeX + 2 && x < edgeX + 7) masks.edgeBright[y * w + x] = 1;
  }
  return { image: { width: w, height: h, data }, masks };
}

export interface SensorOptions {
  iso: number;
  seed?: number;
  /** Electrons at full scale at ISO 100. Default 50 000, in the range of a modern full-frame body. */
  fullWellAtBase?: number;
  /** Read noise in electrons at ISO 100; it grows slowly with gain. Default 3. */
  readNoise?: number;
  /** Simulate an RGGB mosaic and a bilinear demosaic, so chroma noise is spatially correlated as it is on a real RAW. */
  bayer?: boolean;
  /** Multiplier applied to the electron count of each channel (a white balance, as the raw sees it). Default neutral. */
  channelGain?: readonly [number, number, number];
}

/** Electrons at full scale at an ISO. */
export const peakElectrons = (iso: number, fullWellAtBase = 50_000) => fullWellAtBase * 100 / Math.max(50, iso);
export const readNoiseElectrons = (iso: number, base = 3) => base * (1 + 0.12 * Math.log2(Math.max(100, iso) / 100));

/** Channel an RGGB mosaic samples at a pixel: red at (even, even), blue at (odd, odd), green elsewhere. */
export const bayerChannel = (x: number, y: number) => (y & 1) === 0 && (x & 1) === 0 ? 0 : (y & 1) === 1 && (x & 1) === 1 ? 2 : 1;

/** Bilinear demosaic of an RGGB mosaic (one float per pixel). */
export function demosaicBilinear(mosaic: Float32Array, width: number, height: number): LinearImage {
  const out = new Float32Array(width * height * 3);
  const at = (x: number, y: number) => mosaic[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3, evenX = !(x & 1), evenY = !(y & 1);
    const plus = (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 4;
    const cross = (at(x - 1, y - 1) + at(x + 1, y - 1) + at(x - 1, y + 1) + at(x + 1, y + 1)) / 4;
    const horizontal = (at(x - 1, y) + at(x + 1, y)) / 2, vertical = (at(x, y - 1) + at(x, y + 1)) / 2;
    const here = at(x, y);
    if (evenX && evenY) { out[i] = here; out[i + 1] = plus; out[i + 2] = cross; }
    else if (!evenX && !evenY) { out[i] = cross; out[i + 1] = plus; out[i + 2] = here; }
    else if (!evenX && evenY) { out[i] = horizontal; out[i + 1] = here; out[i + 2] = vertical; }
    else { out[i] = vertical; out[i + 1] = here; out[i + 2] = horizontal; }
  }
  return { width, height, data: out };
}

/** The same scene through the same mosaic and demosaic with no noise: the fair reference for a Bayer run. */
export function noiseFreeReference(scene: LinearImage, bayer: boolean): LinearImage {
  if (!bayer) return scene;
  const { width, height } = scene;
  const mosaic = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) mosaic[y * width + x] = scene.data[(y * width + x) * 3 + bayerChannel(x, y)];
  return demosaicBilinear(mosaic, width, height);
}

/** Adds Poisson-Gaussian noise. Returns linear light, unclipped (negative values are real read-noise excursions). */
export function addSensorNoise(scene: LinearImage, options: SensorOptions): LinearImage {
  const random = rng((options.seed ?? 1) * 7919 + Math.round(options.iso));
  const peak = peakElectrons(options.iso, options.fullWellAtBase), read = readNoiseElectrons(options.iso, options.readNoise);
  const gain = options.channelGain ?? [1, 1, 1];
  const { width, height } = scene;
  const sample = (v: number, c: number) => (poisson(Math.max(0, v) * peak * gain[c], random) + read * gaussian(random)) / (peak * gain[c]);
  if (!options.bayer) {
    const data = new Float32Array(scene.data.length);
    for (let i = 0; i < data.length; i++) data[i] = sample(scene.data[i], i % 3);
    return { width, height, data };
  }
  const mosaic = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = bayerChannel(x, y);
    mosaic[y * width + x] = sample(scene.data[(y * width + x) * 3 + c], c);
  }
  return demosaicBilinear(mosaic, width, height);
}

const encode = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
};
export const decodeSrgb8 = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** 8-bit sRGB RGBA, the form the preview pipeline filters. */
export function toRgba8(image: LinearImage): Uint8ClampedArray {
  const out = new Uint8ClampedArray(image.width * image.height * 4);
  for (let p = 0; p < image.width * image.height; p++) {
    for (let c = 0; c < 3; c++) out[p * 4 + c] = Math.round(encode(image.data[p * 3 + c]));
    out[p * 4 + 3] = 255;
  }
  return out;
}

/** Unrounded display values (0 to 255) of a linear image, three per pixel: the reference the metrics compare against. */
export function toDisplayFloat(image: LinearImage): Float32Array {
  const out = new Float32Array(image.data.length);
  for (let i = 0; i < out.length; i++) out[i] = encode(image.data[i]);
  return out;
}
