/**
 * Classical measurements of one photo from a small sRGB copy (long edge about 512 px). Every value comes with how
 * sure it is, or "unknown" with a reason. No model: local contrast, noise statistics and colour contrast only.
 */
import { SRGB_TO_LINEAR, srgbToOklab } from '../develop/colour';
import { boxBlur } from '../develop/filters';
import { known, unknown, type Box, type Measures } from '../engine/types';

export interface Rgba { data: Uint8ClampedArray | Uint8Array; width: number; height: number }

const BLOCK = 16;

/** Grey 0..1 (encoded luminance) per pixel. */
export function greyOf({ data, width, height }: Rgba): Float32Array {
  const g = new Float32Array(width * height);
  for (let i = 0; i < g.length; i += 1) g[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  return g;
}

/** Robust noise sigma (8-bit units): median absolute Laplacian over the smoothest quarter of blocks. */
export function noiseSigma(grey: Float32Array, width: number, height: number): number | null {
  const lap: number[] = [];
  const blocks: { energy: number; values: number[] }[] = [];
  for (let by = 0; by + BLOCK <= height; by += BLOCK) for (let bx = 0; bx + BLOCK <= width; bx += BLOCK) {
    const values: number[] = [];
    let energy = 0, mean = 0;
    for (let y = by + 1; y < by + BLOCK - 1; y += 1) for (let x = bx + 1; x < bx + BLOCK - 1; x += 1) {
      const i = y * width + x;
      const v = (4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - width] - grey[i + width]) * 255;
      values.push(Math.abs(v)); energy += v * v; mean += grey[i];
    }
    mean /= values.length;
    // Skip blocks that are nearly black or white: clipping hides noise there.
    if (mean > 0.06 && mean < 0.94) blocks.push({ energy, values });
  }
  if (blocks.length < 8) return null;
  blocks.sort((a, b) => a.energy - b.energy);
  for (const block of blocks.slice(0, Math.max(4, Math.floor(blocks.length / 4)))) lap.push(...block.values);
  lap.sort((a, b) => a - b);
  // For Gaussian noise the 4-neighbour Laplacian has sigma × sqrt(20); median |x| = 0.6745 sigma.
  return lap[Math.floor(lap.length / 2)] / 0.6745 / Math.sqrt(20);
}

export function measure(rgba: Rgba): Measures {
  const { data, width, height } = rgba;
  const n = width * height;
  const grey = greyOf(rgba);
  let hi = 0, lo = 0, sumL = 0, sa = 0, sb = 0;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    if (r >= 254 || g >= 254 || b >= 254) hi += 1;
    if (r <= 2 && g <= 2 && b <= 2) lo += 1;
    const [L, A, B] = srgbToOklab(r, g, b);
    lab[i * 3] = L; lab[i * 3 + 1] = A; lab[i * 3 + 2] = B;
    sumL += L; sa += A; sb += B;
  }
  const sigma = noiseSigma(grey, width, height);

  // Local sharpness per block: mean squared gradient minus what noise alone would give.
  const bx = Math.max(1, Math.floor(width / BLOCK)), by = Math.max(1, Math.floor(height / BLOCK));
  const sharp = new Float32Array(bx * by);
  const noiseFloor = sigma !== null ? (sigma / 255) ** 2 * 2 : 0;
  for (let y = 0; y < by; y += 1) for (let x = 0; x < bx; x += 1) {
    let acc = 0, count = 0;
    for (let yy = Math.max(1, y * BLOCK); yy < Math.min(height - 1, (y + 1) * BLOCK); yy += 1) {
      for (let xx = Math.max(1, x * BLOCK); xx < Math.min(width - 1, (x + 1) * BLOCK); xx += 1) {
        const i = yy * width + xx;
        const gx = grey[i + 1] - grey[i - 1], gy = grey[i + width] - grey[i - width];
        acc += gx * gx + gy * gy; count += 1;
      }
    }
    sharp[y * bx + x] = count ? Math.max(0, acc / count - noiseFloor) : 0;
  }
  const sorted = [...sharp].sort((a, b) => b - a);
  const top = sorted.slice(0, Math.max(1, Math.floor(sorted.length * 0.03)));
  const peak = top.reduce((s, v) => s + v, 0) / top.length;
  // Map gradient energy to 0..1: 0.004 is about a crisp edge at this size.
  const sharpness01 = Math.min(1, Math.sqrt(peak / 0.004));

  const subject = findSubject(lab, sharp, width, height, bx, by);
  let subjectSharpness: Measures['subjectSharpness'] = unknown('No clear subject was found.');
  if (subject.known) {
    const b = subject.value;
    let best = 0;
    for (let y = Math.floor(b.y * by); y < Math.ceil((b.y + b.h) * by); y += 1) for (let x = Math.floor(b.x * bx); x < Math.ceil((b.x + b.w) * bx); x += 1) {
      best = Math.max(best, sharp[Math.min(by - 1, y) * bx + Math.min(bx - 1, x)]);
    }
    subjectSharpness = known(sorted[0] > 0 ? Math.min(1, Math.sqrt(best / sorted[0])) : 0, subject.confidence);
  }

  return {
    sharpness: sigma !== null && sigma > 12 ? known(sharpness01, 'low') : known(sharpness01, n > 40_000 ? 'high' : 'medium'),
    subjectSharpness,
    lightness: sumL / n,
    clippedHighlights: hi / n,
    clippedShadows: lo / n,
    noise: sigma !== null ? known(sigma, 'medium') : unknown('Too little smooth area to measure noise.'),
    subject,
    dhash: dhash(grey, width, height),
    meanLab: [sumL / n, sa / n, sb / n],
  };
}

/**
 * Where the subject probably is: blocks that are both sharp and stand out in colour or lightness from the picture's
 * surroundings, with a mild preference for the middle. Returns a box and a confidence, or unknown.
 */
export function findSubject(lab: Float32Array, sharp: Float32Array, width: number, height: number, bx: number, by: number): Measures['subject'] {
  if (bx < 4 || by < 4) return unknown('The picture is too small to look for a subject.');
  // Block mean colour.
  const blocks = bx * by;
  const mean = new Float32Array(blocks * 3);
  for (let y = 0; y < by * BLOCK && y < height; y += 1) for (let x = 0; x < bx * BLOCK && x < width; x += 1) {
    const b = Math.floor(y / BLOCK) * bx + Math.floor(x / BLOCK), i = y * width + x;
    mean[b * 3] += lab[i * 3]; mean[b * 3 + 1] += lab[i * 3 + 1]; mean[b * 3 + 2] += lab[i * 3 + 2];
  }
  for (let i = 0; i < mean.length; i += 1) mean[i] /= BLOCK * BLOCK;
  // Background estimate: the border blocks' median-ish mean.
  let bL = 0, bA = 0, bB = 0, count = 0;
  for (let y = 0; y < by; y += 1) for (let x = 0; x < bx; x += 1) {
    if (x > 0 && y > 0 && x < bx - 1 && y < by - 1) continue;
    const b = y * bx + x; bL += mean[b * 3]; bA += mean[b * 3 + 1]; bB += mean[b * 3 + 2]; count += 1;
  }
  bL /= count; bA /= count; bB /= count;
  let maxSharp = 0;
  for (const v of sharp) maxSharp = Math.max(maxSharp, v);
  if (maxSharp <= 0) return unknown('Nothing in the picture is sharp enough to call a subject.');
  const score = new Float32Array(blocks);
  for (let y = 0; y < by; y += 1) for (let x = 0; x < bx; x += 1) {
    const b = y * bx + x;
    const contrast = Math.hypot((mean[b * 3] - bL) * 1.2, (mean[b * 3 + 1] - bA) * 3, (mean[b * 3 + 2] - bB) * 3);
    const centre = 1 - 0.35 * Math.hypot((x + 0.5) / bx - 0.5, (y + 0.5) / by - 0.5);
    score[b] = Math.sqrt(sharp[b] / maxSharp) * (0.4 + Math.min(1, contrast / 0.15)) * centre;
  }
  const smooth = boxBlur(score, bx, by, 1);
  let max = 0, at = 0;
  for (let i = 0; i < blocks; i += 1) if (smooth[i] > max) { max = smooth[i]; at = i; }
  const threshold = max * 0.45;
  // Grow a connected region from the peak.
  const inside = new Uint8Array(blocks);
  const stack = [at];
  inside[at] = 1;
  let x0 = bx, y0 = by, x1 = 0, y1 = 0, size = 0;
  while (stack.length) {
    const b = stack.pop()!;
    const x = b % bx, y = Math.floor(b / bx);
    size += 1; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= bx || ny >= by) continue;
      const nb = ny * bx + nx;
      if (!inside[nb] && smooth[nb] >= threshold) { inside[nb] = 1; stack.push(nb); }
    }
  }
  const share = size / blocks;
  if (share > 0.6) return unknown('The whole picture is about equally sharp, so no single subject stands out.');
  let mean2 = 0;
  for (let i = 0; i < blocks; i += 1) mean2 += smooth[i];
  mean2 /= blocks;
  const standOut = max / Math.max(1e-6, mean2);
  const box: Box = { x: x0 / bx, y: y0 / by, w: (x1 - x0 + 1) / bx, h: (y1 - y0 + 1) / by };
  const confidence = standOut > 4 && share < 0.3 ? 'high' : standOut > 2.5 ? 'medium' : 'low';
  return known(box, confidence);
}

/** 64-bit difference hash of a 9×8 shrink, as 16 hex characters. */
export function dhash(grey: Float32Array, width: number, height: number): string {
  const cells = new Float32Array(72);
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 9; x += 1) {
    let acc = 0, count = 0;
    for (let yy = Math.floor((y * height) / 8); yy < Math.floor(((y + 1) * height) / 8); yy += 1) {
      for (let xx = Math.floor((x * width) / 9); xx < Math.floor(((x + 1) * width) / 9); xx += 1) { acc += grey[yy * width + xx]; count += 1; }
    }
    cells[y * 9 + x] = count ? acc / count : 0;
  }
  let hex = '';
  for (let y = 0; y < 8; y += 1) {
    let byte = 0;
    for (let x = 0; x < 8; x += 1) byte = (byte << 1) | (cells[y * 9 + x] > cells[y * 9 + x + 1] ? 1 : 0);
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hashDistance(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < 16; i += 2) {
    let x = parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
}

/** Linear luminance histogram helper for the automatic edit: percentiles of linear Y from an sRGB copy. */
export function linearPercentiles(rgba: Rgba, ps: readonly number[]): number[] {
  const n = rgba.width * rgba.height;
  const hist = new Uint32Array(1024);
  for (let i = 0; i < n; i += 1) {
    const y = 0.2126 * SRGB_TO_LINEAR[rgba.data[i * 4]] + 0.7152 * SRGB_TO_LINEAR[rgba.data[i * 4 + 1]] + 0.0722 * SRGB_TO_LINEAR[rgba.data[i * 4 + 2]];
    hist[Math.min(1023, Math.floor(y * 1023))] += 1;
  }
  return ps.map((p) => {
    let seen = 0;
    for (let v = 0; v < 1024; v += 1) { seen += hist[v]; if (seen >= p * n) return v / 1023; }
    return 1;
  });
}
