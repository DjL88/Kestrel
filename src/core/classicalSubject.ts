/**
 * A model-free subject finder: where in the photo is the thing the photographer meant, found from the photo's own
 * pixels by classical measurement alone (no learned model, no weights, nothing fetched).
 *
 * The cues, each measured on a coarse working grid (about 256 cells along the long edge):
 *   - focus: local Laplacian energy at two scales, minus the frame's own noise floor, so a sharp subject stands out
 *     from a soft background and high-ISO grain does not;
 *   - separation: how far each cell's colour (OKLab) is from a background colour model built from the frame's border,
 *     so a bird or aircraft against plain sky is found even when it is not "sharper" than the sky;
 *   - the camera's AF point, when the file gives one, and a weak preference for the centre.
 * They are combined into one score, thresholded with hysteresis, the strongest one to three regions kept, refined once
 * against a subject-versus-background colour model, holes filled, and the edge refined at the input resolution with the
 * colour guided filter. Then it checks itself: too small, too large, spread along the border, ragged or weakly
 * supported results are refused (null) or marked low confidence, and low confidence means no local edits.
 *
 * Pure maths: no DOM, no workers, no I/O. Never claims to know what the subject is, only where a distinct region is.
 */
import type { SubjectGrid } from './maskTypes';
import { guidedFilterColour } from './guidedFilter';

export interface SubjectFindInput { rgba: Uint8ClampedArray; width: number; height: number; focusBox?: { x: number; y: number; w: number; h: number } | null }
export interface SubjectFound {
  /** From maskTypes, ready for createSubjectMask. */
  grid: SubjectGrid;
  /** width × height of the input, 0..1, soft edges. */
  weights: Float32Array;
  box: { x: number; y: number; w: number; h: number };
  confidence: 'high' | 'medium' | 'low';
  method: 'focus-and-separation' | 'focus-box' | 'sharp-region' | 'none';
  coverage: number;
}

/** Working grid long edge (cells) for the coarse cues. */
const WORK_EDGE = 256;
/** Long edge of the SubjectGrid written into the recipe (the validator allows 8 to 512). */
export const CLASSICAL_GRID_EDGE = 256;
/** Below this share of the frame nothing is offered; above MAX_COVERAGE it is not a subject. */
export const MIN_COVERAGE = 0.003;
export const MAX_COVERAGE = 0.8;
/** A sharp-region result covering more than this share of the frame is a sharp landscape, so its confidence is low. */
export const LANDSCAPE_COVERAGE = 0.4;

/** A "sharpest area" that covers much of the frame is the whole sharp landscape, not a subject: no local edits for it. */
export function notALandscape(method: SubjectFound['method'], coverage: number, confidence: SubjectFound['confidence']): SubjectFound['confidence'] {
  return method === 'sharp-region' && coverage > LANDSCAPE_COVERAGE ? 'low' : confidence;
}
/** Share of the frame's edge a subject may run along before it is more likely background. */
export const MAX_BORDER_TOUCH = 0.6;
/** At most this many separate regions (two or three birds, a pair of aircraft). */
const MAX_REGIONS = 3;

// ---------------------------------------------------------------- small helpers

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (lo: number, hi: number, v: number) => { const t = clamp01((v - lo) / (hi - lo)); return t * t * (3 - 2 * t); };

/** Sorted sample of at most about 6000 values (strided), for quantiles; a full sort of every cell is not needed. */
function sortedSample(values: Float32Array): Float32Array {
  const stride = Math.max(1, Math.floor(values.length / 6000));
  const out = new Float32Array(Math.ceil(values.length / stride));
  for (let i = 0, j = 0; i < values.length; i += stride, j += 1) out[j] = values[i];
  return out.sort();
}

/** Box mean of radius r (window (2r+1)², clipped at the edges) via a summed-area table. */
function boxBlur(values: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return Float32Array.from(values);
  const stride = w + 1;
  const table = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let row = 0;
    for (let x = 0; x < w; x += 1) { row += values[y * w + x]; table[(y + 1) * stride + x + 1] = table[y * stride + x + 1] + row; }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (table[y1 * stride + x1] - table[y0 * stride + x1] - table[y1 * stride + x0] + table[y0 * stride + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** Binary dilation (max) or erosion (min) with a square of radius r, separable. */
function morph(mask: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  if (r < 1) return Uint8Array.from(mask);
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const want = dilate ? 1 : 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let v = dilate ? 0 : 1;
    for (let k = Math.max(0, x - r), e = Math.min(w - 1, x + r); k <= e; k += 1) if (mask[y * w + k] === want) { v = want; break; }
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let v = dilate ? 0 : 1;
    for (let k = Math.max(0, y - r), e = Math.min(h - 1, y + r); k <= e; k += 1) if (tmp[k * w + x] === want) { v = want; break; }
    out[y * w + x] = v;
  }
  return out;
}

/** 4-connected components of a binary mask: labels (0 = none, 1..n) and each component's cells. */
function components(mask: Uint8Array, w: number, h: number): { labels: Int32Array; members: number[][] } {
  const labels = new Int32Array(w * h);
  const members: number[][] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start += 1) {
    if (!mask[start] || labels[start]) continue;
    const id = members.length + 1;
    const cells: number[] = [];
    labels[start] = id; stack.push(start);
    while (stack.length) {
      const i = stack.pop() as number;
      cells.push(i);
      const x = i % w, y = (i - x) / w;
      if (x > 0 && mask[i - 1] && !labels[i - 1]) { labels[i - 1] = id; stack.push(i - 1); }
      if (x < w - 1 && mask[i + 1] && !labels[i + 1]) { labels[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && mask[i - w] && !labels[i - w]) { labels[i - w] = id; stack.push(i - w); }
      if (y < h - 1 && mask[i + w] && !labels[i + w]) { labels[i + w] = id; stack.push(i + w); }
    }
    members.push(cells);
  }
  return { labels, members };
}

/** Fill holes: every background cell not reachable from the frame's edge becomes subject. */
function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x += 1) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop() as number;
    const x = i % w, y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) out[i] = outside[i] ? 0 : 1;
  return out;
}

/** Otsu's threshold of values in 0..1 (64 bins). */
function otsu(values: Float32Array): number {
  const bins = 64, hist = new Float64Array(bins);
  for (let i = 0; i < values.length; i += 1) hist[Math.min(bins - 1, Math.floor(clamp01(values[i]) * bins))] += 1;
  const total = values.length;
  let sumAll = 0;
  for (let b = 0; b < bins; b += 1) sumAll += b * hist[b];
  let wB = 0, sumB = 0, best = 0, bestT = 0.5;
  for (let b = 0; b < bins; b += 1) {
    wB += hist[b];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += b * hist[b];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; bestT = (b + 1) / bins; }
  }
  return bestT;
}

// ---------------------------------------------------------------- colour

const LINEAR = (() => {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) { const c = i / 255; table[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  return table;
})();

/** OKLab from linear-light sRGB 0..1 (Björn Ottosson, 2020). */
function oklabLinear(lr: number, lg: number, lb: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Chroma counts a little more than lightness: shading changes L across one surface, a different object changes hue. */
const CHROMA_WEIGHT = 1.4;

interface Clusters { centres: Float32Array; radius: Float32Array; weight: Float32Array; k: number }

/** Weighted k-means of 3-vectors (farthest-point start, deterministic). Clusters with under `minShare` of weight dropped. */
function kmeans(points: Float32Array, weights: Float32Array | null, kWanted: number, minShare: number, iterations = 8): Clusters | null {
  const n = points.length / 3;
  if (n === 0) return null;
  const k0 = Math.min(kWanted, n);
  const centres = new Float32Array(k0 * 3);
  const wt = (i: number) => (weights ? weights[i] : 1);
  // Start from the weighted mean's nearest point, then repeatedly the point farthest from every centre so far.
  let mx = 0, my = 0, mz = 0, ws = 0;
  for (let i = 0; i < n; i += 1) { const q = wt(i); mx += points[i * 3] * q; my += points[i * 3 + 1] * q; mz += points[i * 3 + 2] * q; ws += q; }
  if (!(ws > 0)) return null;
  mx /= ws; my /= ws; mz /= ws;
  const nearest = new Float32Array(n).fill(Infinity);
  let first = 0, firstD = Infinity;
  for (let i = 0; i < n; i += 1) { const d = (points[i * 3] - mx) ** 2 + (points[i * 3 + 1] - my) ** 2 + (points[i * 3 + 2] - mz) ** 2; if (d < firstD) { firstD = d; first = i; } }
  let k = 0;
  let pick = first;
  while (k < k0) {
    centres[k * 3] = points[pick * 3]; centres[k * 3 + 1] = points[pick * 3 + 1]; centres[k * 3 + 2] = points[pick * 3 + 2];
    k += 1;
    let far = -1, farD = 0;
    for (let i = 0; i < n; i += 1) {
      const d = (points[i * 3] - centres[(k - 1) * 3]) ** 2 + (points[i * 3 + 1] - centres[(k - 1) * 3 + 1]) ** 2 + (points[i * 3 + 2] - centres[(k - 1) * 3 + 2]) ** 2;
      if (d < nearest[i]) nearest[i] = d;
      // Weight the spread by the point's weight so a single stray pixel rarely becomes a centre.
      const score = nearest[i] * Math.sqrt(wt(i));
      if (score > farD) { farD = score; far = i; }
    }
    if (far < 0 || farD < 1e-8) break;
    pick = far;
  }
  const assign = new Int32Array(n);
  const sums = new Float64Array(k * 4);
  for (let it = 0; it < iterations; it += 1) {
    sums.fill(0);
    for (let i = 0; i < n; i += 1) {
      let best = 0, bestD = Infinity;
      for (let c = 0; c < k; c += 1) {
        const d = (points[i * 3] - centres[c * 3]) ** 2 + (points[i * 3 + 1] - centres[c * 3 + 1]) ** 2 + (points[i * 3 + 2] - centres[c * 3 + 2]) ** 2;
        if (d < bestD) { bestD = d; best = c; }
      }
      assign[i] = best;
      const q = wt(i);
      sums[best * 4] += points[i * 3] * q; sums[best * 4 + 1] += points[i * 3 + 1] * q; sums[best * 4 + 2] += points[i * 3 + 2] * q; sums[best * 4 + 3] += q;
    }
    for (let c = 0; c < k; c += 1) if (sums[c * 4 + 3] > 0) for (let j = 0; j < 3; j += 1) centres[c * 3 + j] = sums[c * 4 + j] / sums[c * 4 + 3];
  }
  const spread = new Float64Array(k), mass = new Float64Array(k);
  for (let i = 0; i < n; i += 1) {
    const c = assign[i], q = wt(i);
    spread[c] += q * ((points[i * 3] - centres[c * 3]) ** 2 + (points[i * 3 + 1] - centres[c * 3 + 1]) ** 2 + (points[i * 3 + 2] - centres[c * 3 + 2]) ** 2);
    mass[c] += q;
  }
  const keep: number[] = [];
  for (let c = 0; c < k; c += 1) if (mass[c] >= minShare * ws) keep.push(c);
  if (keep.length === 0) return null;
  const out: Clusters = { centres: new Float32Array(keep.length * 3), radius: new Float32Array(keep.length), weight: new Float32Array(keep.length), k: keep.length };
  keep.forEach((c, j) => {
    out.centres.set(centres.subarray(c * 3, c * 3 + 3), j * 3);
    out.radius[j] = Math.sqrt(spread[c] / mass[c]);
    out.weight[j] = mass[c] / ws;
  });
  return out;
}

/** The clusters that pass a test, or null when none do. */
function keepClusters(clusters: Clusters, keep: (c: number) => boolean): Clusters | null {
  const ids: number[] = [];
  for (let c = 0; c < clusters.k; c += 1) if (keep(c)) ids.push(c);
  if (ids.length === 0) return null;
  const out: Clusters = { centres: new Float32Array(ids.length * 3), radius: new Float32Array(ids.length), weight: new Float32Array(ids.length), k: ids.length };
  ids.forEach((c, j) => { out.centres.set(clusters.centres.subarray(c * 3, c * 3 + 3), j * 3); out.radius[j] = clusters.radius[c]; out.weight[j] = clusters.weight[c]; });
  return out;
}

/** Distance from a point to the nearest cluster, in units of that cluster's spread plus `floor`. */
function nearestScaled(clusters: Clusters, x: number, y: number, z: number, floor: number): number {
  let best = Infinity;
  for (let c = 0; c < clusters.k; c += 1) {
    const d = Math.sqrt((x - clusters.centres[c * 3]) ** 2 + (y - clusters.centres[c * 3 + 1]) ** 2 + (z - clusters.centres[c * 3 + 2]) ** 2) / (clusters.radius[c] + floor);
    if (d < best) best = d;
  }
  return best;
}

/** Plain distance to the nearest centre. */
function nearestPlain(clusters: Clusters, x: number, y: number, z: number): number {
  let best = Infinity;
  for (let c = 0; c < clusters.k; c += 1) {
    const d = (x - clusters.centres[c * 3]) ** 2 + (y - clusters.centres[c * 3 + 1]) ** 2 + (z - clusters.centres[c * 3 + 2]) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// ---------------------------------------------------------------- the cues on the working grid

interface Cues {
  w: number; h: number; cell: number;
  /** OKLab per cell, interleaved, chroma pre-weighted. */
  lab: Float32Array;
  /** Focus 0..1 per cell (noise-corrected, smoothed). */
  focus: Float32Array;
}

/**
 * Laplacian over gradient, per cell: a sharp edge or fine texture gives about 1.5 to 2, an edge blurred over a few
 * pixels well under 1. Detail below EDGE_SOFT counts for EDGE_FLOOR of its energy.
 */
const EDGE_SOFT = 0.7, EDGE_SHARP = 1.3, EDGE_FLOOR = 0.3;

function measureCues(rgba: Uint8ClampedArray, W: number, H: number): Cues {
  const cell = Math.max(1, Math.ceil(Math.max(W, H) / WORK_EDGE));
  const w = Math.ceil(W / cell), h = Math.ceil(H / cell);
  const cells = w * h;
  const sumR = new Float32Array(cells), sumG = new Float32Array(cells), sumB = new Float32Array(cells), count = new Float32Array(cells);
  const colCell = new Int32Array(W);
  for (let x = 0; x < W; x += 1) colCell[x] = (x / cell) | 0;
  const luma = new Float32Array(W * H);
  for (let y = 0, p = 0, i = 0; y < H; y += 1) {
    const cy = ((y / cell) | 0) * w;
    for (let x = 0; x < W; x += 1, p += 4, i += 1) {
      const c = cy + colCell[x];
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      sumR[c] += LINEAR[r]; sumG[c] += LINEAR[g]; sumB[c] += LINEAR[b]; count[c] += 1;
      luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  // Laplacian energy at full resolution and at half resolution (fine feathers, and detail that survives grain).
  // Alongside, the gradient: Laplacian over gradient is about 1 / edge width, whatever the contrast, so a bright but
  // blurred highlight (bokeh) does not pass for detail just because it is bright.
  const e1 = new Float32Array(cells), n1 = new Float32Array(cells), g1 = new Float32Array(cells);
  for (let y = 1; y < H - 1; y += 1) {
    const cy = ((y / cell) | 0) * w;
    for (let x = 1, i = y * W + 1; x < W - 1; x += 1, i += 1) {
      const centre = luma[i];
      const lap = 4 * centre - luma[i - 1] - luma[i + 1] - luma[i - W] - luma[i + W];
      const dx = luma[i + 1] - centre, dy = luma[i + W] - centre;
      const c = cy + colCell[x];
      e1[c] += lap < 0 ? -lap : lap; g1[c] += (dx < 0 ? -dx : dx) + (dy < 0 ? -dy : dy); n1[c] += 1;
    }
  }
  const HW = W >> 1, HH = H >> 1;
  const e2 = new Float32Array(cells), n2 = new Float32Array(cells), g2 = new Float32Array(cells);
  if (HW >= 8 && HH >= 8) {
    const half = new Float32Array(HW * HH);
    for (let y = 0; y < HH; y += 1) for (let x = 0, i = 2 * y * W; x < HW; x += 1, i += 2) half[y * HW + x] = 0.25 * (luma[i] + luma[i + 1] + luma[i + W] + luma[i + W + 1]);
    for (let y = 1; y < HH - 1; y += 1) {
      const cy = (((2 * y) / cell) | 0) * w;
      for (let x = 1, i = y * HW + 1; x < HW - 1; x += 1, i += 1) {
        const centre = half[i];
        const lap = 4 * centre - half[i - 1] - half[i + 1] - half[i - HW] - half[i + HW];
        const dx = half[i + 1] - centre, dy = half[i + HW] - centre;
        const c = cy + colCell[2 * x];
        e2[c] += lap < 0 ? -lap : lap; g2[c] += (dx < 0 ? -dx : dx) + (dy < 0 ? -dy : dy); n2[c] += 1;
      }
    }
  }
  for (let c = 0; c < cells; c += 1) {
    e1[c] = n1[c] ? e1[c] / n1[c] : 0; g1[c] = n1[c] ? g1[c] / n1[c] : 0;
    e2[c] = n2[c] ? e2[c] / n2[c] : 0; g2[c] = n2[c] ? g2[c] / n2[c] : 0;
  }
  // Average over a few cells so one cell's grain does not count as detail.
  const r = cell >= 3 ? 1 : 2;
  const normalise = (energy: Float32Array, gradient: Float32Array): Float32Array => {
    const smooth = boxBlur(energy, w, h, r);
    const slope = boxBlur(gradient, w, h, r);
    const sorted = sortedSample(smooth);
    const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
    // The noise floor is the energy of the flattest tenth of the frame: grain (or a blurred backdrop's last detail).
    const floor = Math.max(0.4, at(0.1));
    const base = 1.5 * floor + 0.3;
    const top = at(0.995);
    const span = Math.max(top - base, 1.5 * floor, 1.5);
    return Float32Array.from(smooth, (v, c) => clamp01((v - base) / span) * (EDGE_FLOOR + (1 - EDGE_FLOOR) * smoothstep(EDGE_SOFT, EDGE_SHARP, v / (slope[c] + 1))));
  };
  const f1 = normalise(e1, g1), f2 = HW >= 8 && HH >= 8 ? normalise(e2, g2) : f1;
  const focus = new Float32Array(cells);
  for (let c = 0; c < cells; c += 1) focus[c] = Math.max(f1[c], f2[c]);
  const lab = new Float32Array(cells * 3);
  for (let c = 0; c < cells; c += 1) {
    const q = count[c] || 1;
    const [L, a, b] = oklabLinear(sumR[c] / q, sumG[c] / q, sumB[c] / q);
    lab[c * 3] = L; lab[c * 3 + 1] = a * CHROMA_WEIGHT; lab[c * 3 + 2] = b * CHROMA_WEIGHT;
  }
  return { w, h, cell, lab, focus };
}

// ---------------------------------------------------------------- the finder

interface Region { mask: Uint8Array; seedScore: number; regions: number }

/**
 * Find the subject in a photo (long edge at most 1024 px is expected; larger works, more slowly) without any learned
 * model. Returns null when nothing distinct enough is there, or a result whose `confidence` says how far to trust it:
 * 'high' only when the focus, the colour separation and the camera's AF box all agree; 'low' means use no local edits.
 */
export function findSubjectClassical(input: SubjectFindInput): SubjectFound | null {
  const { rgba, width: W, height: H } = input;
  if (!(Number.isInteger(W) && Number.isInteger(H) && W >= 16 && H >= 16) || rgba.length < W * H * 4) return null;
  const cues = measureCues(rgba, W, H);
  const { w, h, lab, focus } = cues;
  const cells = w * h;
  const box = validBox(input.focusBox);

  // --- background colour model from the frame's border (cells that look sharp are left out: a subject at the edge).
  const band = Math.max(2, Math.round(0.04 * Math.min(w, h)));
  const borderCells: number[] = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (x < band || y < band || x >= w - band || y >= h - band) borderCells.push(y * w + x);
  let modelCells = borderCells.filter((c) => focus[c] < 0.35);
  if (modelCells.length < 0.4 * borderCells.length) modelCells = borderCells;
  const borderPts = new Float32Array(modelCells.length * 3);
  modelCells.forEach((c, j) => borderPts.set(lab.subarray(c * 3, c * 3 + 3), j * 3));
  const background = kmeans(borderPts, null, 6, 0.04);
  if (!background) return null;
  let borderFocus = 0;
  for (const c of modelCells) borderFocus += focus[c];
  borderFocus /= modelCells.length;

  // --- colour distinctness, 0..1.
  const distinct = new Float32Array(cells);
  for (let c = 0; c < cells; c += 1) {
    const d = nearestScaled(background, lab[c * 3], lab[c * 3 + 1], lab[c * 3 + 2], 0.02);
    distinct[c] = smoothstep(1.8, 5, d);
  }
  const distinctSmooth = boxBlur(distinct, w, h, 1).map(clamp01);

  // --- priors: a weak preference for the centre, a stronger one for the AF box.
  const prior = new Float32Array(cells);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const u = (x + 0.5) / w, v = (y + 0.5) / h;
    const centre = 0.6 + 0.4 * Math.exp(-((u - 0.5) ** 2 + (v - 0.5) ** 2) / (2 * 0.3 * 0.3));
    let p = centre;
    if (box) {
      const dx = Math.max(box.x - u, 0, u - (box.x + box.w)) / Math.max(0.05, box.w);
      const dy = Math.max(box.y - v, 0, v - (box.y + box.h)) / Math.max(0.05, box.h);
      const inBox = Math.exp(-(dx * dx + dy * dy) / (2 * 1.2 * 1.2));
      p = 0.35 * centre + 0.65 * (0.55 + 0.45 * inBox);
    }
    prior[y * w + x] = p;
  }

  // --- one saliency score. A plain backdrop (sky) lets colour count for more; a busy one leans on focus.
  // Plain means little detail AND few colours along the border (sky, a studio wall), not merely out of focus: blurred
  // foliage with bright bokeh is soft but busy, and there colour alone must not make a subject.
  let spread = 0;
  for (let c = 0; c < background.k; c += 1) spread += background.weight[c] * background.radius[c];
  const plain = borderFocus < 0.06 && spread < 0.03;
  const colourWeight = plain ? 0.55 : 0.35;
  const saliency = new Float32Array(cells);
  for (let c = 0; c < cells; c += 1) {
    const f = focus[c], d = distinctSmooth[c];
    const s = (1 - colourWeight) * f + colourWeight * d + 0.35 * Math.sqrt(Math.max(0, f * d));
    saliency[c] = clamp01(s) * prior[c];
  }

  const region = selectRegions(saliency, focus, w, h, box);
  if (!region) return null;
  const refinedRegion = refineByColour(region.mask, lab, saliency, w, h);
  const mask = fillHoles(refinedRegion.mask, w, h);

  // --- statistics for validation.
  let area = 0, fIn = 0, fOut = 0, dIn = 0, dOut = 0, sIn = 0, sOut = 0;
  for (let c = 0; c < cells; c += 1) {
    if (mask[c]) { area += 1; fIn += focus[c]; dIn += distinct[c]; sIn += saliency[c]; }
    else { fOut += focus[c]; dOut += distinct[c]; sOut += saliency[c]; }
  }
  if (area === 0 || area === cells) return null;
  fIn /= area; dIn /= area; sIn /= area; fOut /= cells - area; dOut /= cells - area; sOut /= cells - area;
  const coarseCoverage = area / cells;
  if (coarseCoverage < MIN_COVERAGE * 0.7 || coarseCoverage > MAX_COVERAGE * 1.05) return null;

  // --- soft edges at the input resolution.
  const weights = softWeights(mask, cues, rgba, W, H, refinedRegion.models);
  let coverage = 0, bx0 = W, by0 = H, bx1 = -1, by1 = -1;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const v = weights[y * W + x];
    coverage += v;
    if (v >= 0.5) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  }
  coverage /= W * H;
  if (bx1 < 0 || coverage < MIN_COVERAGE || coverage > MAX_COVERAGE) return null;
  const found = { x: bx0 / W, y: by0 / H, w: (bx1 + 1 - bx0) / W, h: (by1 + 1 - by0) / H };

  // --- checks.
  let edgeCells = 0, edgeHits = 0;
  for (let x = 0; x < w; x += 1) { edgeCells += 2; edgeHits += mask[x] + mask[(h - 1) * w + x]; }
  for (let y = 1; y < h - 1; y += 1) { edgeCells += 2; edgeHits += mask[y * w] + mask[y * w + w - 1]; }
  const borderTouch = edgeHits / edgeCells;
  let perimeter = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (!mask[i]) continue;
    if ((x > 0 && !mask[i - 1]) || (x < w - 1 && !mask[i + 1]) || (y > 0 && !mask[i - w]) || (y < h - 1 && !mask[i + w])) perimeter += 1;
  }
  // 1 for a disc; a bird with spread wings is perhaps 2 to 3; a mask that is all edge is ragged.
  const raggedness = perimeter / (2 * Math.sqrt(Math.PI * area));
  const focusRatio = (fIn + 0.02) / (fOut + 0.02);
  const strongFocus = fIn > 0.12 && focusRatio > 2.5;
  const strongSeparation = dIn - dOut > 0.3 && dIn > 0.4;
  const evidence = region.seedScore > 0.3 && (sIn + 0.01) / (sOut + 0.01) > 2;
  let boxAgrees = false;
  if (box) {
    const ix = Math.max(0, Math.min(box.x + box.w, found.x + found.w) - Math.max(box.x, found.x));
    const iy = Math.max(0, Math.min(box.y + box.h, found.y + found.h) - Math.max(box.y, found.y));
    const cx = Math.min(w - 1, Math.floor((box.x + box.w / 2) * w)), cy = Math.min(h - 1, Math.floor((box.y + box.h / 2) * h));
    boxAgrees = (ix * iy) / Math.max(1e-6, box.w * box.h) > 0.3 || mask[cy * w + cx] === 1;
  }
  const refused = borderTouch > MAX_BORDER_TOUCH || raggedness > 6 || region.regions > MAX_REGIONS || !evidence
    || thinShare(Array.from(mask.keys()).filter((c) => mask[c]), w, h) > 0.7;

  let method: SubjectFound['method'];
  if (strongFocus && strongSeparation) method = 'focus-and-separation';
  else if (boxAgrees) method = 'focus-box';
  else if (strongFocus) method = 'sharp-region';
  else method = 'none';

  let confidence: SubjectFound['confidence'];
  if (refused || method === 'none') confidence = 'low';
  else if (strongFocus && strongSeparation && boxAgrees) confidence = 'high';
  else if (box && !boxAgrees) confidence = strongFocus && strongSeparation ? 'medium' : 'low';
  else if (strongFocus || (strongSeparation && plain && focusRatio > 1.5)) confidence = 'medium';
  else confidence = 'low';
  confidence = notALandscape(method, coverage, confidence);

  return { grid: subjectWeightsToGrid(weights, W, H), weights, box: found, confidence, method, coverage };
}

function validBox(box: SubjectFindInput['focusBox']): { x: number; y: number; w: number; h: number } | null {
  if (!box) return null;
  const { x, y, w, h } = box;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || w > 1 || h > 1) return null;
  const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(1, x + w), y1 = Math.min(1, y + h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** A piece with more than this share of cells that vanish when eroded by one cell is a twig or a line, not a subject. */
const THIN_PIECE = 0.6;

/** Whether any cell of the group lies inside the box (the box in picture fractions, the cells on the w by h grid). */
function overlapsBox(group: readonly number[], w: number, h: number, box: { x: number; y: number; w: number; h: number }): boolean {
  const x0 = box.x * w, x1 = (box.x + box.w) * w, y0 = box.y * h, y1 = (box.y + box.h) * h;
  for (const c of group) {
    const x = c % w + 0.5, y = Math.floor(c / w) + 0.5;
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) return true;
  }
  return false;
}

/** The share of a group's cells that a one-cell erosion removes: near 1 for a thin line, small for a solid body. */
function thinShare(group: readonly number[], w: number, h: number): number {
  const set = new Set(group);
  let gone = 0;
  for (const c of group) {
    const x = c % w, y = (c - x) / w;
    const inside = x > 0 && x < w - 1 && y > 0 && y < h - 1 && set.has(c - 1) && set.has(c + 1) && set.has(c - w) && set.has(c + w);
    if (!inside) gone += 1;
  }
  return group.length ? gone / group.length : 1;
}

/** Hysteresis threshold of the saliency, then the strongest one to three regions. */
function selectRegions(saliency: Float32Array, focus: Float32Array, w: number, h: number, box: { x: number; y: number; w: number; h: number } | null = null): Region | null {
  const cells = w * h;
  let peak = 0;
  for (let c = 0; c < cells; c += 1) if (saliency[c] > peak) peak = saliency[c];
  if (peak < 0.3) return null;
  const high = Math.max(otsu(saliency), 0.28, 0.45 * peak);
  const low = 0.6 * high;
  const loose = new Uint8Array(cells);
  for (let c = 0; c < cells; c += 1) loose[c] = saliency[c] > low ? 1 : 0;
  // A small closing joins the pieces of one textured subject.
  const closed = morph(morph(loose, w, h, 1, true), w, h, 1, false);
  const { members } = components(closed, w, h);
  const scored: { cells: number[]; score: number; peak: number; focus: number; edge: boolean; thin: number }[] = [];
  for (const group of members) {
    let score = 0, top = 0, sharp = 0, edge = false;
    for (const c of group) {
      score += saliency[c]; sharp += focus[c];
      if (saliency[c] > top) top = saliency[c];
      const x = c % w;
      if (x === 0 || x === w - 1 || c < w || c >= cells - w) edge = true;
    }
    // A region cut by the frame (a perch, a horizon, a branch) is less likely the subject than one wholly inside it.
    if (top > high) scored.push({ cells: group, score: edge ? 0.7 * score : score, peak: top, focus: sharp / group.length, edge, thin: thinShare(group, w, h) });
  }
  if (scored.length === 0) return null;
  // Pieces under the camera's focus box are what was aimed at. When any exist, the rest (moss, a branch, a bright
  // blob behind) are not candidates, however large; when none does, the box says nothing and all stay.
  if (box) {
    const aimed = scored.filter((g) => overlapsBox(g.cells, w, h, box));
    if (aimed.length) scored.splice(0, scored.length, ...aimed);
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const minCells = Math.max(4, 0.002 * cells);
  // A second or third subject must be about as sharp as the first: a bright out-of-focus highlight is distinct in
  // colour but is not a subject.
  const comparable = (g: (typeof scored)[number]) => g !== best && !g.edge && g.score >= 0.3 * best.score && g.cells.length >= minCells && g.focus >= 0.4 * best.focus
    && g.thin < THIN_PIECE;
  const kept = scored.filter((g, i) => i === 0 || comparable(g)).slice(0, MAX_REGIONS);
  // Many comparable regions means no single subject stands out.
  const rivals = 1 + scored.filter(comparable).length;
  const mask = new Uint8Array(cells);
  for (const g of kept) for (const c of g.cells) mask[c] = 1;
  return { mask, seedScore: best.peak, regions: rivals };
}

/**
 * One pass of a subject-versus-background colour model (a light GrabCut without the graph cut): near the found region,
 * each cell goes to whichever model its colour is nearer, blended with the saliency. Skipped when the two models do not
 * separate (a brown bird on brown reeds), where it would only add noise.
 */
/** Subject and background colour models, and how well they separate the found region from its surroundings (0..1). */
interface ColourModels { fg: Clusters; bg: Clusters; separation: number }

function refineByColour(seed: Uint8Array, lab: Float32Array, saliency: Float32Array, w: number, h: number): { mask: Uint8Array; models: ColourModels | null } {
  const cells = w * h;
  const reach = Math.max(3, Math.round(0.05 * Math.max(w, h)));
  const near = morph(seed, w, h, reach, true);
  const ring = morph(seed, w, h, 2, true);
  // The subject model comes from the region's interior only: its edge cells mix subject and background colour.
  const core = morph(seed, w, h, 1, false);
  const fgIdx: number[] = [], coreIdx: number[] = [], bgIdx: number[] = [];
  for (let c = 0; c < cells; c += 1) { if (seed[c]) { fgIdx.push(c); if (core[c]) coreIdx.push(c); } else if (!ring[c]) bgIdx.push(c); }
  if (fgIdx.length < 8 || bgIdx.length < 16) return { mask: seed, models: null };
  const modelIdx = coreIdx.length >= Math.max(8, 0.3 * fgIdx.length) ? coreIdx : fgIdx;
  const gather = (idx: number[], stride: number) => {
    const picked = idx.filter((_, j) => j % stride === 0);
    const pts = new Float32Array(picked.length * 3);
    const wts = new Float32Array(picked.length);
    picked.forEach((c, j) => { pts.set(lab.subarray(c * 3, c * 3 + 3), j * 3); wts[j] = 0.2 + saliency[c]; });
    return { pts, wts };
  };
  const fgS = gather(modelIdx, Math.max(1, Math.floor(modelIdx.length / 6000)));
  const bgS = gather(bgIdx, Math.max(1, Math.floor(bgIdx.length / 8000)));
  const fgAll = kmeans(fgS.pts, fgS.wts, 4, 0.05);
  const bg = kmeans(bgS.pts, null, 8, 0.01);
  // A subject cluster that sits inside the background model is the edge's mixed colour (or background caught in the
  // region), not the subject: it would pull the surrounding sky in.
  // When most of the subject shares the background's colours, pruning would leave a caricature: keep them all and let
  // the separation test below decide whether colour helps at all.
  const pruned = fgAll && bg ? keepClusters(fgAll, (c) => nearestScaled(bg, fgAll.centres[c * 3], fgAll.centres[c * 3 + 1], fgAll.centres[c * 3 + 2], 0.01) >= 1.5) : null;
  let prunedWeight = 0;
  if (pruned) for (let c = 0; c < pruned.k; c += 1) prunedWeight += pruned.weight[c];
  const fg = pruned && prunedWeight >= 0.6 ? pruned : fgAll;
  if (!fg || !bg) return { mask: seed, models: null };
  const prob = new Float32Array(cells);
  let inP = 0, outP = 0, outN = 0;
  for (let c = 0; c < cells; c += 1) {
    if (!near[c]) continue;
    const df = nearestPlain(fg, lab[c * 3], lab[c * 3 + 1], lab[c * 3 + 2]), db = nearestPlain(bg, lab[c * 3], lab[c * 3 + 1], lab[c * 3 + 2]);
    const p = (db * db + 1e-6) / (df * df + db * db + 2e-6);
    prob[c] = p;
    if (seed[c]) inP += p; else { outP += p; outN += 1; }
  }
  inP /= fgIdx.length; outP = outN ? outP / outN : 0;
  if (inP - outP < 0.25) return { mask: seed, models: null };
  const models = { fg, bg, separation: inP - outP };
  let sMax = 0;
  for (const c of fgIdx) if (saliency[c] > sMax) sMax = saliency[c];
  const unary = new Float32Array(cells);
  for (let c = 0; c < cells; c += 1) {
    if (!near[c]) continue;
    unary[c] = 0.55 * prob[c] + 0.25 * clamp01(saliency[c] / (0.5 * sMax + 1e-6)) + 0.2 * seed[c];
  }
  const smooth = boxBlur(unary, w, h, 1);
  const grown = new Uint8Array(cells);
  for (let c = 0; c < cells; c += 1) grown[c] = near[c] && smooth[c] > 0.5 ? 1 : 0;
  // Keep only the parts connected to the original regions.
  const { labels, members } = components(grown, w, h);
  const keep = new Uint8Array(members.length + 1);
  for (const c of fgIdx) if (labels[c]) keep[labels[c]] = 1;
  const out = new Uint8Array(cells);
  let size = 0;
  for (let c = 0; c < cells; c += 1) if (labels[c] && keep[labels[c]]) { out[c] = 1; size += 1; }
  // A colour model that swallows the frame (or loses the subject) is not trusted.
  if (size < 0.5 * fgIdx.length || size > 3 * fgIdx.length + 0.05 * cells) return { mask: seed, models };
  return { mask: out, models };
}

/**
 * Upsample the coarse mask and refine its edge at the input resolution. In a band around the coarse edge each pixel is
 * first judged by the subject and background colour models (when they separate), then the colour guided filter ties
 * the result to the photo's own edges. Sure inside and sure outside are left as they were.
 */
function softWeights(mask: Uint8Array, cues: Cues, rgba: Uint8ClampedArray, W: number, H: number, models: ColourModels | null): Float32Array {
  const { w, h, cell } = cues;
  const soft = boxBlur(Float32Array.from(mask), w, h, 2);
  let cx0 = w, cy0 = h, cx1 = -1, cy1 = -1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (soft[y * w + x] > 0) { if (x < cx0) cx0 = x; if (x > cx1) cx1 = x; if (y < cy0) cy0 = y; if (y > cy1) cy1 = y; }
  const out = new Float32Array(W * H);
  if (cx1 < 0) return out;
  const pad = 3;
  const x0 = Math.max(0, (cx0 - pad) * cell), y0 = Math.max(0, (cy0 - pad) * cell);
  const x1 = Math.min(W, (cx1 + 1 + pad) * cell), y1 = Math.min(H, (cy1 + 1 + pad) * cell);
  const cw = x1 - x0, ch = y1 - y0;
  const coarse = new Float32Array(cw * ch), init = new Float32Array(cw * ch);
  // Per-pixel colour decisions are only as good as the models's separation; a noisy, many-coloured pair counts for less.
  const colourTrust = models ? smoothstep(0.3, 0.6, models.separation) : 0;
  const R = new Float32Array(cw * ch), G = new Float32Array(cw * ch), B = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y += 1) {
    const fy = Math.min(h - 1, Math.max(0, (y0 + y + 0.5) / cell - 0.5));
    const gy = Math.floor(fy), ty = fy - gy, gy1 = Math.min(h - 1, gy + 1);
    for (let x = 0; x < cw; x += 1) {
      const fx = Math.min(w - 1, Math.max(0, (x0 + x + 0.5) / cell - 0.5));
      const gx = Math.floor(fx), tx = fx - gx, gx1 = Math.min(w - 1, gx + 1);
      const v = (soft[gy * w + gx] * (1 - tx) + soft[gy * w + gx1] * tx) * (1 - ty) + (soft[gy1 * w + gx] * (1 - tx) + soft[gy1 * w + gx1] * tx) * ty;
      const i = y * cw + x, p = ((y0 + y) * W + x0 + x) * 4;
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      coarse[i] = v;
      R[i] = r / 255; G[i] = g / 255; B[i] = b / 255;
      let a = v;
      if (models && v > 0.001 && v < 0.999) {
        const [L, A, Bb] = oklabLinear(LINEAR[r], LINEAR[g], LINEAR[b]);
        const df = nearestPlain(models.fg, L, A * CHROMA_WEIGHT, Bb * CHROMA_WEIGHT), db = nearestPlain(models.bg, L, A * CHROMA_WEIGHT, Bb * CHROMA_WEIGHT);
        const pc = (db * db + 1e-6) / (df * df + db * db + 2e-6);
        // Far from the coarse edge the coarse value still leads, so a stray matching colour cannot start an island.
        const trust = (1 - Math.abs(2 * v - 1) * 0.6) * colourTrust;
        a = trust * smoothstep(0.3, 0.7, pc) + (1 - trust) * v;
      }
      init[i] = a;
    }
  }
  const radius = models ? Math.max(1, Math.round(cell * 0.75)) : Math.max(2, Math.round(cell * 1.5));
  const refined = guidedFilterColour([R, G, B], init, cw, ch, radius, models ? 1e-3 : 2e-3);
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
    const i = y * cw + x, c = coarse[i];
    let v: number;
    if (c <= 0.001) v = 0;
    else if (c >= 0.999) v = 1;
    else v = smoothstep(0.2, 0.8, refined ? refined[i] : init[i]);
    out[(y0 + y) * W + x0 + x] = v;
  }
  return out;
}

/** Area-average the weights onto a SubjectGrid (row-major w × h bytes, base64), long edge CLASSICAL_GRID_EDGE. */
export function subjectWeightsToGrid(weights: Float32Array, W: number, H: number): SubjectGrid {
  const long = Math.min(CLASSICAL_GRID_EDGE, Math.max(W, H));
  const gw = W >= H ? long : Math.max(8, Math.round((long * W) / H));
  const gh = W >= H ? Math.max(8, Math.round((long * H) / W)) : long;
  const sums = new Float64Array(gw * gh), counts = new Float64Array(gw * gh);
  for (let y = 0; y < H; y += 1) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / H)) * gw;
    for (let x = 0; x < W; x += 1) {
      const g = gy + Math.min(gw - 1, Math.floor((x * gw) / W));
      sums[g] += weights[y * W + x]; counts[g] += 1;
    }
  }
  let binary = '';
  for (let i = 0; i < gw * gh; i += 1) binary += String.fromCharCode(Math.round(clamp01(counts[i] ? sums[i] / counts[i] : 0) * 255));
  return { w: gw, h: gh, data: btoa(binary) };
}
