/**
 * Measurements for the real-camera denoise check. Everything works on 16-bit display-encoded RGB frames (R, G, B per pixel)
 * and reads 128 px blocks chosen from the UNPROCESSED frame, so the same places are compared before and after.
 * Nothing here looks at picture content by eye: it returns numbers and block positions.
 */
import { decodeSrgb16 } from '../../src/core/linearRgb16';
import { detailKeptLinear } from '../../src/core/ownDenoiseImage';
import { gat, planeSigma, planeSigmasOf, type NoiseModel } from '../../src/core/ownDenoise';

export const BLOCK = 128;
export interface Frame16 { width: number; height: number; data: Uint16Array }
export interface Block { x: number; y: number; mean: number; score: number; clipped: number }

const LUT = (() => { const t = new Float32Array(65536); for (let i = 0; i < 65536; i++) t[i] = decodeSrgb16(i); return t; })();
export const median = (v: ArrayLike<number>): number => { const s = Float64Array.from(v as ArrayLike<number>).sort(); return s.length ? s[s.length >> 1] : NaN; };
export const quantile = (v: ArrayLike<number>, q: number): number => { const s = Float64Array.from(v as ArrayLike<number>).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const luma16 = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 65535;

/** Copy of the BLOCK x BLOCK pixels at (x0, y0), as three Uint16 per pixel. */
export function blockPixels(f: Frame16, x0: number, y0: number, size = BLOCK): Uint16Array {
  const out = new Uint16Array(size * size * 3);
  for (let y = 0; y < size; y++) out.set(f.data.subarray(((y0 + y) * f.width + x0) * 3, ((y0 + y) * f.width + x0 + size) * 3), y * size * 3);
  return out;
}

/** Every full 128 px block of the frame with its mean display luma, a noise-robust structure score and clipped share. */
export function scanBlocks(f: Frame16): Block[] {
  const out: Block[] = [], cells = BLOCK / 4;
  const cell = new Float32Array(cells * cells);
  for (let by = 0; by + BLOCK <= f.height; by += BLOCK) for (let bx = 0; bx + BLOCK <= f.width; bx += BLOCK) {
    let sum = 0, clip = 0;
    cell.fill(0);
    for (let y = 0; y < BLOCK; y++) {
      const row = ((by + y) * f.width + bx) * 3;
      for (let x = 0; x < BLOCK; x++) {
        const i = row + x * 3, r = f.data[i], g = f.data[i + 1], b = f.data[i + 2];
        const l = luma16(r, g, b); sum += l;
        cell[(y >> 2) * cells + (x >> 2)] += l / 16;
        if (r >= 65000 || g >= 65000 || b >= 65000 || r <= 40 || g <= 40 || b <= 40) clip++;
      }
    }
    let score = 0, n = 0;
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      if (x + 1 < cells) { score += Math.abs(cell[y * cells + x] - cell[y * cells + x + 1]); n++; }
      if (y + 1 < cells) { score += Math.abs(cell[y * cells + x] - cell[(y + 1) * cells + x]); n++; }
    }
    out.push({ x: bx, y: by, mean: sum / (BLOCK * BLOCK), score: score / n, clipped: clip / (BLOCK * BLOCK) });
  }
  return out;
}

export function chooseBlocks(blocks: Block[], flat = 16, detail = 12, quiet = 96): { flat: Block[]; detail: Block[]; quiet: Block[] } {
  const ok = blocks.filter(b => b.clipped === 0 && b.mean > 0.06 && b.mean < 0.8);
  const flats = [...ok].sort((a, b) => a.score - b.score).slice(0, flat);
  const rich = blocks.filter(b => b.clipped < 0.01 && b.mean > 0.04 && b.mean < 0.96).sort((a, b) => b.score - a.score).slice(0, detail);
  return { flat: flats, detail: rich, quiet: [...ok].sort((a, b) => a.score - b.score).slice(0, quiet) };
}

const linearPlane = (px: Uint16Array, channel: number) => { const n = px.length / 3, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = LUT[px[i * 3 + channel]]; return o; };
const linearRgb = (px: Uint16Array) => { const o = new Float32Array(px.length); for (let i = 0; i < px.length; i++) o[i] = LUT[px[i]]; return o; };
/** Display luma 0..255 and the two colour-difference planes in 8-bit codes (BT.601 style: 0.564 (B-Y), 0.713 (R-Y)). */
function displayPlanes(px: Uint16Array) {
  const n = px.length / 3, y = new Float32Array(n), cb = new Float32Array(n), cr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 3] / 257, g = px[i * 3 + 1] / 257, b = px[i * 3 + 2] / 257, l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    y[i] = l; cb[i] = 0.564 * (b - l); cr[i] = 0.713 * (r - l);
  }
  return { y, cb, cr };
}

export interface NoiseReading { sigmaY: number; sigmaCb: number; sigmaCr: number; stabY: number; stabU: number; stabV: number }
/** Noise in the flat blocks: display codes (8-bit scale) and the core's own stabilised units; the median over the blocks. */
export function readNoise(f: Frame16, flat: Block[], model: NoiseModel): NoiseReading {
  const r = { sY: [] as number[], sCb: [] as number[], sCr: [] as number[], y: [] as number[], u: [] as number[], v: [] as number[] };
  for (const b of flat) {
    const px = blockPixels(f, b.x, b.y), d = displayPlanes(px);
    r.sY.push(planeSigma(d.y, BLOCK, BLOCK)); r.sCb.push(planeSigma(d.cb, BLOCK, BLOCK)); r.sCr.push(planeSigma(d.cr, BLOCK, BLOCK));
    const s = planeSigmasOf(linearRgb(px), BLOCK, BLOCK, model); r.y.push(s.y); r.u.push(s.u); r.v.push(s.v);
  }
  return { sigmaY: median(r.sY), sigmaCb: median(r.sCb), sigmaCr: median(r.sCr), stabY: median(r.y), stabU: median(r.u), stabV: median(r.v) };
}

export interface DetailReading { kept: number; worstBlock: number; edgeKept: number; overshootP999: number; overshootShare: number }
const box = (p: Float32Array, w: number, h: number, r: number) => {
  const o = new Float32Array(p.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) { s += p[j * w + i]; n++; }
    o[y * w + x] = s / n;
  }
  return o;
};
const windowExtreme = (p: Float32Array, w: number, h: number, r: number, max: boolean) => {
  const o = new Float32Array(p.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let e = max ? -Infinity : Infinity;
    for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) { const v = p[j * w + i]; e = max ? Math.max(e, v) : Math.min(e, v); }
    o[y * w + x] = e;
  }
  return o;
};

/** Fine-detail kept (the core's own guard measure, per block), edge contrast kept, and overshoot beyond the unprocessed neighbourhood. */
export function readDetail(before: Frame16, after: Frame16, detail: Block[], model: NoiseModel): DetailReading {
  const kept: number[] = [], worst: number[] = [], edge: number[] = [], over: number[] = [];
  let overCount = 0, overTotal = 0;
  for (const b of detail) {
    const pb = blockPixels(before, b.x, b.y), pa = blockPixels(after, b.x, b.y);
    const k = detailKeptLinear(linearPlane(pb, 1), linearPlane(pa, 1), BLOCK, BLOCK, model);
    kept.push(k.ratio); worst.push(k.worstBlock);
    const yb = displayPlanes(pb).y, ya = displayPlanes(pa).y;
    // Edge contrast: gradient magnitude of the 2 px smoothed luma at the strongest 3% of the BEFORE pixels (far above the noise).
    const sb = box(yb, BLOCK, BLOCK, 1), sa = box(ya, BLOCK, BLOCK, 1);
    const grad = (s: Float32Array, i: number) => Math.hypot(s[i + 1] - s[i - 1], s[i + BLOCK] - s[i - BLOCK]);
    const idx: number[] = [];
    for (let y = 2; y < BLOCK - 2; y++) for (let x = 2; x < BLOCK - 2; x++) idx.push(y * BLOCK + x);
    const gb = idx.map(i => grad(sb, i)), thr = quantile(gb, 0.97);
    let sumB = 0, sumA = 0;
    idx.forEach((i, j) => { if (gb[j] >= thr) { sumB += gb[j]; sumA += grad(sa, i); } });
    edge.push(sumB > 0 ? sumA / sumB : NaN);
    // Overshoot: how far the result goes outside the 5 x 5 range of the unprocessed pixels (0 = never).
    const hi = windowExtreme(yb, BLOCK, BLOCK, 2, true), lo = windowExtreme(yb, BLOCK, BLOCK, 2, false);
    for (const i of idx) { const o = Math.max(0, ya[i] - hi[i], lo[i] - ya[i]); over.push(o); overTotal++; if (o > 2) overCount++; }
  }
  return { kept: median(kept), worstBlock: Math.min(...worst), edgeKept: median(edge), overshootP999: quantile(over, 0.999), overshootShare: overCount / Math.max(1, overTotal) };
}

export interface BandingReading { zeroDiffShare: number; levels: number }
/** In the flat blocks: share of equal neighbouring 8-bit luma values and distinct 8-bit luma levels (a flatter result than before points to banding). */
export function readBanding(f: Frame16, flat: Block[]): BandingReading {
  let zero = 0, total = 0; const levels: number[] = [];
  for (const b of flat) {
    const y = displayPlanes(blockPixels(f, b.x, b.y)).y, q = y.map(v => Math.round(v)), seen = new Set<number>();
    for (let i = 0; i < q.length; i++) { seen.add(q[i]); if (i % BLOCK < BLOCK - 1) { total++; if (q[i] === q[i + 1]) zero++; } }
    levels.push(seen.size);
  }
  return { zeroDiffShare: zero / Math.max(1, total), levels: median(levels) };
}

const lab = (r: number, g: number, b: number): [number, number, number] => {
  const lin = (v: number) => { const c = Math.min(1, Math.max(0, v / 255)); return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lr = lin(r), lg = lin(g), lb = lin(b);
  const X = (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047, Y = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb, Z = (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883;
  const fn = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
  return [116 * fn(Y) - 16, 500 * (fn(X) - fn(Y)), 200 * (fn(Y) - fn(Z))];
};
export interface DriftReading { medianDE: number; p95DE: number; wholeFrameDE: number }
/** Colour drift: delta E (CIE76) of the 128 px block means on every 5th block, and of the whole-frame mean. */
export function readDrift(before: Frame16, after: Frame16, blocks: Block[]): DriftReading {
  const mean = (f: Frame16, b: Block) => { let r = 0, g = 0, bl = 0; for (let y = 0; y < BLOCK; y += 2) { const row = ((b.y + y) * f.width + b.x) * 3; for (let x = 0; x < BLOCK; x += 2) { r += f.data[row + x * 3]; g += f.data[row + x * 3 + 1]; bl += f.data[row + x * 3 + 2]; } } const n = (BLOCK / 2) ** 2 * 257; return [r / n, g / n, bl / n] as const; };
  const de = (p: readonly number[], q: readonly number[]) => { const a = lab(p[0], p[1], p[2]), c = lab(q[0], q[1], q[2]); return Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]); };
  const sample = blocks.filter((_, i) => i % 5 === 0), d: number[] = [];
  const sb = [0, 0, 0], sa = [0, 0, 0];
  for (const b of sample) { const mb = mean(before, b), ma = mean(after, b); d.push(de(mb, ma)); for (let c = 0; c < 3; c++) { sb[c] += mb[c]; sa[c] += ma[c]; } }
  const k = Math.max(1, sample.length);
  return { medianDE: median(d), p95DE: quantile(d, 0.95), wholeFrameDE: de(sb.map(v => v / k), sa.map(v => v / k)) };
}

export interface BurstReading { blocks: number; ratioMedian: number; ratioP25: number; ratioP75: number; frameDiffSigma: number; modelSigma: number }
/**
 * Burst agreement. Two adjacent frames of one scene: the lag-3 differences of (A - B) in linear green have variance 4 sigma^2, so
 * sigma = 1.4826 MAD / 2 per flat block. Compared with the blind model's sqrt(a v + b) at the block's mean level (ratio model / frame
 * difference; 1 = agreement). Blocks whose mean level differs by more than 8% between the frames (movement) are skipped.
 */
export function readBurst(a: Frame16, b: Frame16, flat: Block[], model: NoiseModel): BurstReading {
  const ratios: number[] = [], fd: number[] = [], md: number[] = [];
  for (const blk of flat) {
    const ga = linearPlane(blockPixels(a, blk.x, blk.y), 1), gb = linearPlane(blockPixels(b, blk.x, blk.y), 1);
    let ma = 0, mb = 0; for (let i = 0; i < ga.length; i++) { ma += ga[i]; mb += gb[i]; } ma /= ga.length; mb /= gb.length;
    if (ma < 0.004 || Math.abs(ma - mb) / ma > 0.08) continue;
    const d: number[] = [], diff = new Float32Array(ga.length); for (let i = 0; i < diff.length; i++) diff[i] = ga[i] - gb[i];
    for (let y = 0; y < BLOCK; y++) for (let x = 0; x < BLOCK; x++) { const i = y * BLOCK + x; if (x + 3 < BLOCK) d.push(diff[i] - diff[i + 3]); if (y + 3 < BLOCK) d.push(diff[i] - diff[i + 3 * BLOCK]); }
    const c = median(d), mad = median(d.map(v => Math.abs(v - c)));
    const sigmaFd = 1.4826 * mad / 2, sigmaModel = Math.sqrt(Math.max(1e-12, model.a * ma + model.b));
    if (sigmaFd > 0) { ratios.push(sigmaModel / sigmaFd); fd.push(sigmaFd); md.push(sigmaModel); }
  }
  return { blocks: ratios.length, ratioMedian: median(ratios), ratioP25: quantile(ratios, 0.25), ratioP75: quantile(ratios, 0.75), frameDiffSigma: median(fd), modelSigma: median(md) };
}

/** A 16-bit crop as 8-bit RGB, for the contact sheets. */
export function cropRgb8(f: Frame16, x0: number, y0: number, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let c = 0; c < 3; c++) out[(y * size + x) * 3 + c] = Math.min(255, Math.round(f.data[((y0 + y) * f.width + x0 + x) * 3 + c] / 257));
  return out;
}
export { gat };
