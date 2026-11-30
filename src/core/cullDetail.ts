/**
 * InFlight V3: fine detail where a photo is sharpest, measured on a larger preview than the culling measures use.
 *
 * The culling measures (cullSignals.ts) run on a 512 px picture. At that size a camera-sharpened frame reads as sharp
 * almost every time, so the frames of a burst all score within a point or two and their order is noise. The camera
 * also embeds a 1,620 px JPEG (Nikon Z: in the RAW and at the end of its own JPEG), about three times the linear
 * resolution, where a slightly soft eye and a crisp one differ clearly. This measures that difference, model-free:
 * the RMS Laplacian of the sharpest third of the blocks in the focus window (or the sharpest 3 % of the frame when
 * there is no window), with the frame's noise floor taken off.
 *
 * The number is in its own units and depends on the preview's size and the camera's sharpening, so it is only ever
 * compared between frames of one burst (cullGrouping.ts), never against a fixed threshold.
 */
import type { CullBox } from './cullSignals';

/** The long edge of the preview this is meant for (Nikon Z: 1,620 px). Larger pictures are measured as they are. */
export const DETAIL_EDGE = 1620;
/** Share of the frame's blocks averaged when there is no window. */
const PEAK_SHARE = 0.03;
/** Share of the flattest blocks whose energy is the noise floor. */
const NOISE_QUANTILE = 0.1;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface Rgba8Picture { width: number; height: number; data: Uint8ClampedArray }

/**
 * Fine detail (RMS Laplacian, 8-bit luma, noise floor removed) in `window` (fractions of the frame) or, with none, in
 * the sharpest 3 % of the frame. 0 for an empty or mismatched buffer. Never throws.
 */
export function measureDetail(rgba: Uint8ClampedArray, width: number, height: number, window?: CullBox | null): number {
  const w = Math.floor(width), h = Math.floor(height);
  if (!(w > 2 && h > 2) || !rgba || rgba.length < w * h * 4) return 0;
  const B = Math.max(8, Math.min(64, Math.round(Math.max(w, h) / 50)));
  const bw = Math.max(1, Math.floor(w / B)), bh = Math.max(1, Math.floor(h / B));
  const energy = new Float64Array(bw * bh);
  const count = new Float64Array(bw * bh);
  // Luma one row at a time (three rows live), so a 1.75 MP picture needs no full-size float buffer.
  const row = (y: number, out: Float32Array) => {
    for (let x = 0, p = y * w * 4; x < w; x += 1, p += 4) out[x] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
  };
  let above = new Float32Array(w), here = new Float32Array(w), below = new Float32Array(w);
  row(0, above); row(1, here);
  const yEnd = Math.min(h - 1, bh * B), xEnd = Math.min(w - 1, bw * B);
  for (let y = 1; y < yEnd; y += 1) {
    row(y + 1, below);
    const rowBlock = ((y / B) | 0) * bw;
    for (let x = 1; x < xEnd; x += 1) {
      const L = 4 * here[x] - here[x - 1] - here[x + 1] - above[x] - below[x];
      const bi = rowBlock + ((x / B) | 0);
      energy[bi] += L * L;
      count[bi] += 1;
    }
    const spare = above; above = here; here = below; below = spare;
  }
  for (let i = 0; i < energy.length; i += 1) energy[i] = count[i] ? energy[i] / count[i] : 0;
  const sorted = Array.from(energy).sort((a, b) => a - b);
  const floor = sorted[Math.min(sorted.length - 1, Math.floor(NOISE_QUANTILE * (sorted.length - 1)))] ?? 0;
  const detail = (e: number) => Math.sqrt(Math.max(0, e - 1.5 * floor));

  let chosen: number[] = [];
  if (window && finite(window.x) && finite(window.y) && finite(window.w) && finite(window.h) && window.w > 0 && window.h > 0) {
    const x0 = window.x * w, x1 = (window.x + window.w) * w, y0 = window.y * h, y1 = (window.y + window.h) * h;
    for (let by = 0; by < bh; by += 1) {
      const cy = (by + 0.5) * B;
      if (cy < y0 || cy > y1) continue;
      for (let bx = 0; bx < bw; bx += 1) {
        const cx = (bx + 0.5) * B;
        if (cx >= x0 && cx <= x1) chosen.push(energy[by * bw + bx]);
      }
    }
    if (!chosen.length) {
      const bx = Math.min(bw - 1, Math.max(0, Math.floor((window.x + window.w / 2) * w / B)));
      const by = Math.min(bh - 1, Math.max(0, Math.floor((window.y + window.h / 2) * h / B)));
      chosen.push(energy[by * bw + bx]);
    }
    chosen.sort((a, b) => b - a);
    chosen = chosen.slice(0, Math.max(1, Math.ceil(chosen.length / 3)));
  } else {
    chosen = sorted.slice(-Math.max(2, Math.ceil(sorted.length * PEAK_SHARE)));
  }
  let sum = 0;
  for (const e of chosen) sum += detail(e);
  const value = sum / chosen.length;
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}

/**
 * The picture shrunk by an area average so its long edge is at most `maxEdge` (never enlarged; the same picture back
 * when it already fits). Pure and deterministic, so the app and the calibration kit measure the same pixels.
 */
export function shrinkArea(img: Rgba8Picture, maxEdge: number): Rgba8Picture {
  const long = Math.max(img.width, img.height);
  if (!(long > maxEdge)) return img;
  const s = maxEdge / long;
  const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
  const out = new Uint8ClampedArray(w * h * 4);
  const xs = new Int32Array(w + 1);
  for (let x = 0; x <= w; x += 1) xs[x] = Math.min(img.width, Math.floor((x * img.width) / w));
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * img.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = xs[x], x1 = Math.max(x0 + 1, xs[x + 1]);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0, i = (yy * img.width + x0) * 4; xx < x1; xx += 1, i += 4) {
          r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; a += img.data[i + 3]; n += 1;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { width: w, height: h, data: out };
}
