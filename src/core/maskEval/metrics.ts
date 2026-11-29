/**
 * Scores for a subject alpha matte against true alpha. All inputs are 0 to 1, one value per pixel.
 * Lower is better for sad, bandSad, leakage and halo; higher is better for fScore and coverage.
 */
export interface MaskScores {
  /** Boundary F-score at a 2 px tolerance, on the 0.5-thresholded masks. */
  fScore: number;
  /** Mean absolute alpha error over the whole frame. */
  sad: number;
  /** The same error, only over pixels within 4 px of a true edge: where a matte is hard. */
  bandSad: number;
  /** Mean estimated alpha over pixels that are truly background. */
  leakage: number;
  /** Mean estimated alpha in a 1 to 6 px ring of true background around the subject: a halo. */
  halo: number;
  /** Share of true subject alpha the estimate captures, sum(min(a,t)) / sum(t). */
  coverage: number;
}

/** Separable square max (or min) filter of radius r. */
function extremum(a: Float32Array, w: number, h: number, r: number, max: boolean): Float32Array {
  const pick = max ? Math.max : Math.min;
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let v = a[y * w + x];
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k += 1) v = pick(v, a[y * w + k]);
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let v = tmp[y * w + x];
    for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k += 1) v = pick(v, tmp[k * w + x]);
    out[y * w + x] = v;
  }
  return out;
}
export const dilate = (a: Float32Array, w: number, h: number, r: number) => extremum(a, w, h, r, true);
export const erode = (a: Float32Array, w: number, h: number, r: number) => extremum(a, w, h, r, false);

const threshold = (a: Float32Array) => Float32Array.from(a, (v) => (v > 0.5 ? 1 : 0));

function boundary(bin: Float32Array, w: number, h: number): Float32Array {
  const inner = erode(bin, w, h, 1);
  return Float32Array.from(bin, (v, i) => (v > 0.5 && inner[i] < 0.5 ? 1 : 0));
}

/** Boundary F-score: boundary pixels of each mask matched to the other within `tolerance` px (square window). */
export function boundaryFScore(estimate: Float32Array, truth: Float32Array, w: number, h: number, tolerance = 2): number {
  const eb = boundary(threshold(estimate), w, h), tb = boundary(threshold(truth), w, h);
  const nearTruth = dilate(tb, w, h, tolerance), nearEst = dilate(eb, w, h, tolerance);
  let eCount = 0, eHit = 0, tCount = 0, tHit = 0;
  for (let i = 0; i < eb.length; i += 1) {
    if (eb[i] > 0) { eCount += 1; if (nearTruth[i] > 0) eHit += 1; }
    if (tb[i] > 0) { tCount += 1; if (nearEst[i] > 0) tHit += 1; }
  }
  if (tCount === 0) return eCount === 0 ? 1 : 0;
  if (eCount === 0) return 0;
  const precision = eHit / eCount, recall = tHit / tCount;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}

export function scoreMask(estimate: Float32Array, truth: Float32Array, w: number, h: number): MaskScores {
  if (estimate.length !== w * h || truth.length !== w * h) throw new Error('Mask and truth must both be width × height.');
  const near = dilate(truth, w, h, 4), far = erode(truth, w, h, 4);
  // The ring is measured from the edge of whatever alpha exists (a soft edge has none to 0.5), not from the solid core.
  const support = Float32Array.from(truth, (v) => (v >= 0.02 ? 1 : 0));
  const ringOuter = dilate(support, w, h, 6);
  let sad = 0, bandSad = 0, bandN = 0, leak = 0, bgN = 0, halo = 0, haloN = 0, overlap = 0, total = 0;
  for (let i = 0; i < truth.length; i += 1) {
    const t = truth[i], a = Math.min(1, Math.max(0, estimate[i]));
    const err = Math.abs(a - t);
    sad += err;
    if (near[i] - far[i] > 0.05) { bandSad += err; bandN += 1; }
    if (t < 0.02) {
      leak += a; bgN += 1;
      if (ringOuter[i] > 0.5) { halo += a; haloN += 1; }
    }
    overlap += Math.min(a, t); total += t;
  }
  return {
    fScore: boundaryFScore(estimate, truth, w, h),
    sad: sad / truth.length,
    bandSad: bandN ? bandSad / bandN : 0,
    leakage: bgN ? leak / bgN : 0,
    halo: haloN ? halo / haloN : 0,
    coverage: total > 0 ? overlap / total : 1,
  };
}
