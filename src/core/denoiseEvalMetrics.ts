import { scoreRegion } from './trueDetailHybrid';
import type { ChartMasks } from './denoiseEvalScene';

/**
 * Metrics for the denoise validation harness. All are measured on display (sRGB, 0 to 255) pixels of a SYNTHETIC chart
 * with a known clean reference, so they describe how a denoiser behaves on that chart. They are not photographic
 * truth, and there is deliberately no single combined "quality" score: each number answers one question.
 */
export interface EvalMetrics {
  /** Luminance PSNR against the clean reference, dB (higher is better). */
  psnr: number;
  /** Mean structural similarity of luminance against the clean reference, 0 to 1 (higher is better). */
  ssim: number;
  /** Fine-detail contrast retained, the repo benchmark's definition (`scoreRegion().detail`: coherent edge contrast kept against the NOISY original, 0 to 1) on the detail areas. */
  detailKept: number;
  /** Fine contrast against the CLEAN reference in the detail areas: slope of the denoised high-pass on the clean high-pass. 1 = fully kept, above 1 = exaggerated. */
  detailVsClean: number;
  /** Edge halo on the hard step as a share of its height: positive = ringing (bright side too bright, dark side too dark), negative = smearing. 0 is ideal. */
  halo: number;
  /** Banding: RMS error, in 8-bit levels, of the row averages of the smooth gradients against the clean gradient. Posterised steps show up here; noise averages out. */
  banding: number;
  /** Chroma blotches: RMS error, in 8-bit levels, of the 9 x 9 averaged Cb/Cr in flat areas. Low-frequency colour stains show up here. */
  chromaBlotch: number;
  /** Residual luminance noise in flat areas as a share of the noisy input's error (1 = nothing removed, 0 = all removed). */
  flatResidual: number;
  /** Invented texture in flat areas: change in fine-scale energy against the noisy input (`scoreRegion().addedTexture`); above 0 means texture was added. */
  addedTexture: number;
}

const luma = (rgba: Uint8ClampedArray, p: number) => 0.2126 * rgba[p * 4] + 0.7152 * rgba[p * 4 + 1] + 0.0722 * rgba[p * 4 + 2];

export function lumaPlane8(rgba: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let p = 0; p < out.length; p++) out[p] = luma(rgba, p);
  return out;
}

export function lumaPlaneFloat(display: Float32Array): Float32Array {
  const out = new Float32Array(display.length / 3);
  for (let p = 0; p < out.length; p++) out[p] = 0.2126 * display[p * 3] + 0.7152 * display[p * 3 + 1] + 0.0722 * display[p * 3 + 2];
  return out;
}

/** Box mean of radius r with clamped edges, via a running sum per axis. */
export function boxBlur(plane: Float32Array, width: number, height: number, r: number): Float32Array {
  const tmp = new Float32Array(plane.length), out = new Float32Array(plane.length), n = 2 * r + 1;
  for (let y = 0; y < height; y++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += plane[y * width + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x++) {
      tmp[y * width + x] = acc / n;
      acc += plane[y * width + Math.min(width - 1, x + r + 1)] - plane[y * width + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += tmp[Math.min(height - 1, Math.max(0, k)) * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = acc / n;
      acc += tmp[Math.min(height - 1, y + r + 1) * width + x] - tmp[Math.max(0, y - r) * width + x];
    }
  }
  return out;
}

function ssim(a: Float32Array, b: Float32Array, width: number, height: number): number {
  const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2, r = 3;
  const mA = boxBlur(a, width, height, r), mB = boxBlur(b, width, height, r);
  const aa = boxBlur(a.map(v => v * v), width, height, r), bb = boxBlur(b.map(v => v * v), width, height, r);
  const ab = boxBlur(a.map((v, i) => v * b[i]), width, height, r);
  let sum = 0, n = 0;
  for (let y = r; y < height - r; y++) for (let x = r; x < width - r; x++) {
    const i = y * width + x, vA = aa[i] - mA[i] ** 2, vB = bb[i] - mB[i] ** 2, cov = ab[i] - mA[i] * mB[i];
    sum += ((2 * mA[i] * mB[i] + c1) * (2 * cov + c2)) / ((mA[i] ** 2 + mB[i] ** 2 + c1) * (vA + vB + c2));
    n += 1;
  }
  return n ? sum / n : 1;
}

const chromaPlanes = (rgba: Uint8ClampedArray | Float32Array, stride: number) => {
  const n = rgba.length / stride, cb = new Float32Array(n), cr = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const r = rgba[p * stride], g = rgba[p * stride + 1], b = rgba[p * stride + 2];
    cb[p] = -0.1687 * r - 0.3313 * g + 0.5 * b; cr[p] = 0.5 * r - 0.4187 * g - 0.0813 * b;
  }
  return [cb, cr] as const;
};

const rootMean = (sum: number, n: number) => n ? Math.sqrt(sum / n) : 0;

/**
 * @param noisy the noisy 8-bit input
 * @param denoised the denoiser's 8-bit output
 * @param cleanDisplay unrounded display values of the noise-free reference (three per pixel)
 */
export function evaluateDenoise(noisy: Uint8ClampedArray, denoised: Uint8ClampedArray, cleanDisplay: Float32Array, width: number, height: number, masks: ChartMasks): EvalMetrics {
  const clean = lumaPlaneFloat(cleanDisplay), before = lumaPlane8(noisy), after = lumaPlane8(denoised);
  let se = 0;
  for (let p = 0; p < clean.length; p++) se += (after[p] - clean[p]) ** 2;
  const mse = se / clean.length;
  const psnr = mse > 0 ? 10 * Math.log10(255 * 255 / mse) : 99;

  // Detail: same definition as the repo benchmark, and against the clean reference.
  const detailWeight = Float32Array.from(masks.detail);
  const repoDetail = scoreRegion({ data: noisy, width, height }, { data: denoised, width, height }, detailWeight, before);
  const hpClean = new Float32Array(clean.length), hpAfter = new Float32Array(clean.length);
  const blurClean = boxBlur(clean, width, height, 2), blurAfter = boxBlur(after, width, height, 2);
  for (let p = 0; p < clean.length; p++) { hpClean[p] = clean[p] - blurClean[p]; hpAfter[p] = after[p] - blurAfter[p]; }
  let cross = 0, energy = 0;
  for (let p = 0; p < clean.length; p++) if (masks.detail[p]) { cross += hpAfter[p] * hpClean[p]; energy += hpClean[p] ** 2; }

  // Halo around the hard step.
  let eb = 0, nb = 0, ed = 0, nd = 0;
  for (let p = 0; p < clean.length; p++) {
    if (masks.edgeBright[p]) { eb += after[p] - clean[p]; nb += 1; }
    if (masks.edgeDark[p]) { ed += after[p] - clean[p]; nd += 1; }
  }
  const stepDisplay = nb && nd ? (() => { let hi = 0, lo = 0; for (let p = 0; p < clean.length; p++) { if (masks.edgeBright[p]) hi += clean[p]; if (masks.edgeDark[p]) lo += clean[p]; } return hi / nb - lo / nd; })() : 1;
  const halo = nb && nd ? (eb / nb - ed / nd) / stepDisplay : 0;

  // Banding: row averages inside each smooth gradient.
  let bandSum = 0, bandRows = 0;
  for (const region of [masks.flatBright, masks.flatDark]) for (let y = 0; y < height; y++) {
    let a = 0, c = 0, n = 0;
    for (let x = 0; x < width; x++) if (region[y * width + x]) { a += after[y * width + x]; c += clean[y * width + x]; n += 1; }
    if (n) { bandSum += (a / n - c / n) ** 2; bandRows += 1; }
  }

  // Chroma blotches and flat residuals.
  const [cbA, crA] = chromaPlanes(denoised, 4), [cbC, crC] = chromaPlanes(cleanDisplay, 3);
  const cbAb = boxBlur(cbA, width, height, 4), crAb = boxBlur(crA, width, height, 4), cbCb = boxBlur(cbC, width, height, 4), crCb = boxBlur(crC, width, height, 4);
  let chromaSum = 0, chromaN = 0, resAfter = 0, resBefore = 0;
  const margin = 5;
  for (let y = margin; y < height - margin; y++) for (let x = margin; x < width - margin; x++) {
    const p = y * width + x;
    if (!masks.flat[p]) continue;
    chromaSum += (cbAb[p] - cbCb[p]) ** 2 + (crAb[p] - crCb[p]) ** 2; chromaN += 2;
    resAfter += (after[p] - clean[p]) ** 2; resBefore += (before[p] - clean[p]) ** 2;
  }
  return {
    psnr, ssim: ssim(after, clean, width, height),
    detailKept: repoDetail.detail, detailVsClean: energy > 0 ? cross / energy : 1,
    halo, banding: rootMean(bandSum, bandRows), chromaBlotch: rootMean(chromaSum, chromaN),
    flatResidual: resBefore > 0 ? Math.sqrt(resAfter / resBefore) : 0,
    addedTexture: scoreRegion({ data: noisy, width, height }, { data: denoised, width, height }, Float32Array.from(masks.flat), before).addedTexture,
  };
}
