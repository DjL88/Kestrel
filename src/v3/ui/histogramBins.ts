/**
 * Edit's histogram (pure; histogramBins.test.ts): 64 bins of luminance with the red, green and blue lines, from the picture
 * on screen, and the clipping said in words ("Highlights: 0.4% clipped"), never shown by colour alone.
 */

export const BINS = 64;

export interface Histogram {
  luma: Float32Array;
  red: Float32Array;
  green: Float32Array;
  blue: Float32Array;
  /** Share of pixels with any channel at 255 / every channel at 0. */
  highlightsClipped: number;
  shadowsClipped: number;
  pixels: number;
}

/** Counts every `step`-th pixel of RGBA bytes. Bins are normalised so the tallest luminance bin is 1. */
export function histogramOf(rgba: ArrayLike<number>, step = 1): Histogram {
  const luma = new Float32Array(BINS), red = new Float32Array(BINS), green = new Float32Array(BINS), blue = new Float32Array(BINS);
  let hi = 0, lo = 0, n = 0;
  const stride = Math.max(1, Math.floor(step)) * 4;
  for (let i = 0; i + 3 < rgba.length; i += stride) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma[Math.min(BINS - 1, (y * BINS / 256) | 0)] += 1;
    red[(r * BINS / 256) | 0] += 1;
    green[(g * BINS / 256) | 0] += 1;
    blue[(b * BINS / 256) | 0] += 1;
    if (r >= 255 || g >= 255 || b >= 255) hi += 1;
    if (r === 0 && g === 0 && b === 0) lo += 1;
    n += 1;
  }
  let top = 0;
  for (const bins of [luma, red, green, blue]) for (const v of bins) top = Math.max(top, v);
  if (top > 0) for (const bins of [luma, red, green, blue]) for (let i = 0; i < BINS; i += 1) bins[i] /= top;
  return { luma, red, green, blue, highlightsClipped: n ? hi / n : 0, shadowsClipped: n ? lo / n : 0, pixels: n };
}

/** A share as words use it: "0.4%", "12%", "less than 0.1%" (the `{share}` of the clipping lines). */
export function shareText(share: number, format: (n: number) => string = String): { key: 'shareTiny' | 'shareValue'; value: string } {
  if (!Number.isFinite(share) || share <= 0) return { key: 'shareValue', value: format(0) };
  const percent = share * 100;
  if (percent < 0.1) return { key: 'shareTiny', value: format(0.1) };
  return { key: 'shareValue', value: format(percent >= 10 ? Math.round(percent) : Math.round(percent * 10) / 10) };
}

/** The points of an SVG polyline for one channel, in a box `width` × `height`. */
export function histogramPath(bins: Float32Array, width: number, height: number): string {
  const points: string[] = [];
  for (let i = 0; i < bins.length; i += 1) {
    const x = (i / (bins.length - 1)) * width;
    const y = height - Math.max(0, Math.min(1, bins[i])) * height;
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return points.join(' ');
}
