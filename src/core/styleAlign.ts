/**
 * Line up a person's final JPEG with the neutral develop of its RAW, when the final may be cropped and resized, then
 * sample both on the same grid for the style calibration (src/core/styleCalibration.ts).
 *
 * The final is treated as an axis-aligned crop of the develop at an unknown scale. A coarse-to-fine search (48, 192,
 * then 512 px) tries crop widths from the whole frame down to MIN_CROP and every position, scoring each by normalised
 * cross-correlation of high-passed log brightness, so the person's own exposure, tone and colour changes do not
 * matter. The crop is recorded, never fitted. Rotated or mirrored finals, and other pictures, score low and are left
 * out as not aligned. The desktop tool does the same in Rust (crates/kestrel-raw/src/camera_profile/style.rs).
 *
 * Pure: pixels in, numbers out.
 */
import type { StylePairSamples } from './styleCalibration';

export interface Rgba8 { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

interface Plane { w: number; h: number; v: Float32Array }

/** Smallest crop (fraction of the develop's width) searched. */
export const MIN_CROP = 0.35;
export const GRID_COLUMNS = 48;

function logLuma(img: Rgba8): Plane {
  const v = new Float32Array(img.width * img.height);
  for (let i = 0; i < v.length; i += 1) {
    const d = img.data;
    v[i] = Math.log(1 + 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]);
  }
  return { w: img.width, h: img.height, v };
}

/** Area-average resize (each target pixel averages the source pixels its footprint covers, at least one). */
function resize(p: Plane, w: number, h: number): Plane {
  const out = new Float32Array(w * h);
  const sx = p.w / w;
  const sy = p.h / h;
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(p.h, Math.floor((y + 1) * sy)));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(p.w, Math.floor((x + 1) * sx)));
      let s = 0;
      for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) s += p.v[yy * p.w + xx];
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return { w, h, v: out };
}

/** High-pass: the value minus its 5 x 5 box mean, so only structure (edges, texture) is compared. */
function structure(p: Plane): Plane {
  const out = new Float32Array(p.v.length);
  for (let y = 0; y < p.h; y += 1) {
    for (let x = 0; x < p.w; x += 1) {
      let s = 0;
      let n = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= p.h) continue;
        for (let dx = -2; dx <= 2; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= p.w) continue;
          s += p.v[yy * p.w + xx];
          n += 1;
        }
      }
      out[y * p.w + x] = p.v[y * p.w + x] - s / n;
    }
  }
  return { w: p.w, h: p.h, v: out };
}

/** NCC of the whole final plane against the develop plane at integer offset (ox, oy), ignoring a 2-px border. */
function ncc(fin: Plane, dev: Plane, ox: number, oy: number): number {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
  for (let y = 2; y < fin.h - 2; y += 1) {
    const dy = y + oy;
    if (dy < 0 || dy >= dev.h) continue;
    for (let x = 2; x < fin.w - 2; x += 1) {
      const dx = x + ox;
      if (dx < 0 || dx >= dev.w) continue;
      const a = fin.v[y * fin.w + x];
      const b = dev.v[dy * dev.w + dx];
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n += 1;
    }
  }
  if (n < 16) return -1;
  const cov = sab - (sa * sb) / n;
  const va = saa - (sa * sa) / n;
  const vb = sbb - (sb * sb) / n;
  return va > 1e-9 && vb > 1e-9 ? cov / Math.sqrt(va * vb) : -1;
}

export interface CropMatch {
  /** The final's frame inside the develop, as fractions of the develop's width and height. */
  crop: { x: number; y: number; w: number; h: number };
  score: number;
}

/**
 * Find the final inside the develop. Returns the best crop and its score (NCC, -1 to 1). The caller decides what score
 * counts as aligned (styleCalibration's MIN_ALIGNMENT).
 */
export function findCrop(develop: Rgba8, final: Rgba8): CropMatch {
  const devL = logLuma(develop);
  const finL = logLuma(final);
  const aspect = final.height / final.width;
  const devAspect = develop.height / develop.width;
  // At a level with the final `fw` px wide and crop width fraction c, the develop is fw / c px wide.
  const level = (fw: number, c: number) => {
    const fh = Math.max(8, Math.round(fw * aspect));
    const dw = Math.round(fw / c);
    const dh = Math.round(dw * devAspect);
    return { fin: structure(resize(finL, fw, fh)), dev: structure(resize(devL, dw, dh)), dw, dh, fh };
  };
  const fits = (c: number) => c * aspect / devAspect <= 1.0001;
  // Coarse: every crop width, every position.
  let best = { c: 1, fx: 0, fy: 0, score: -2 };
  const coarse = 48;
  for (let c = 1; c >= MIN_CROP - 1e-9; c -= 0.025) {
    if (!fits(c)) continue;
    const L = level(coarse, c);
    for (let oy = 0; oy <= L.dh - L.fin.h; oy += 1) {
      for (let ox = 0; ox <= L.dw - coarse; ox += 1) {
        const s = ncc(L.fin, L.dev, ox, oy);
        if (s > best.score) best = { c, fx: ox / L.dw, fy: oy / L.dh, score: s };
      }
    }
  }
  // Finer levels: a small neighbourhood of scales and positions around the best so far.
  // Never finer than either picture really is: upsampling would score block edges, not the photo.
  const finest = Math.max(coarse, Math.min(512, final.width, Math.floor(develop.width * best.c)));
  for (const [wanted, span, stepC] of [[192, 0.025, 0.005], [512, 0.004, 0.002]] as const) {
    const fw = Math.min(wanted, finest);
    const around = best;
    let local = { ...around, score: -2 };
    for (let c = around.c + span; c >= around.c - span - 1e-9; c -= stepC) {
      if (c > 1.0001 || c < MIN_CROP * 0.9 || !fits(c)) continue;
      const L = level(fw, Math.min(1, c));
      const cx = Math.round(around.fx * L.dw);
      const cy = Math.round(around.fy * L.dh);
      const r = wanted === 192 ? 4 : 2;
      for (let oy = Math.max(0, cy - r); oy <= Math.min(L.dh - L.fin.h, cy + r); oy += 1) {
        for (let ox = Math.max(0, cx - r); ox <= Math.min(L.dw - fw, cx + r); ox += 1) {
          const s = ncc(L.fin, L.dev, ox, oy);
          if (s > local.score) local = { c: Math.min(1, c), fx: ox / L.dw, fy: oy / L.dh, score: s };
        }
      }
    }
    if (local.score > -2) best = local;
  }
  const ch = (best.c * aspect) / devAspect;
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return { crop: { x: r4(best.fx), y: r4(best.fy), w: r4(best.c), h: r4(Math.min(1, ch)) }, score: Math.round(best.score * 1000) / 1000 };
}

/** Mean of a (2r+1)² box at a position, per channel, and the spread (standard deviation) of its brightness. */
function boxAt(img: Rgba8, x: number, y: number, r: number, out: number[]): number {
  const cx = Math.round(x);
  const cy = Math.round(y);
  let n = 0;
  let l1 = 0;
  let l2 = 0;
  out[0] = out[1] = out[2] = 0;
  for (let yy = Math.max(0, cy - r); yy <= Math.min(img.height - 1, cy + r); yy += 1) {
    for (let xx = Math.max(0, cx - r); xx <= Math.min(img.width - 1, cx + r); xx += 1) {
      const i = (yy * img.width + xx) * 4;
      out[0] += img.data[i]; out[1] += img.data[i + 1]; out[2] += img.data[i + 2];
      const l = 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2];
      l1 += l; l2 += l * l;
      n += 1;
    }
  }
  n = Math.max(1, n);
  for (let c = 0; c < 3; c += 1) out[c] = Math.round(out[c] / n);
  return Math.sqrt(Math.max(0, l2 / n - (l1 / n) ** 2));
}

/** Candidate spots inside each grid cell, as fractions of the cell; the flattest is sampled. */
const SPOTS = [0, -0.3, 0.3].flatMap((dv) => [0, -0.3, 0.3].map((du) => [du, dv] as const));

/**
 * Sample both pictures on a GRID_COLUMNS-wide grid inside the matched frame (a 6% margin kept clear of the edges).
 * In each cell the flattest of nine spots in the final is used (least brightness spread in its box), so samples sit
 * on smooth areas, not edges or fine texture where a pixel of misalignment or JPEG compression changes the value.
 * Each sample averages a box about 1/150 of the frame wide in each picture.
 */
export function sampleGrid(develop: Rgba8, final: Rgba8, crop: CropMatch['crop']): { grid: [number, number]; neutral: number[]; final: number[] } {
  const cols = GRID_COLUMNS;
  const rows = Math.max(12, Math.round((cols * final.height) / final.width));
  const neutral: number[] = [];
  const fin: number[] = [];
  const a = [0, 0, 0];
  const best = [0, 0, 0];
  const b = [0, 0, 0];
  const rf = Math.max(1, Math.round(Math.max(final.width, final.height) / 300));
  const rd = Math.max(1, Math.round((Math.max(final.width, final.height) / 300) * (develop.width * crop.w) / final.width));
  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      let flattest = Infinity;
      let pu = 0;
      let pv = 0;
      for (const [du, dv] of SPOTS) {
        const u = 0.06 + (0.88 * (gx + 0.5 + du)) / cols;
        const v = 0.06 + (0.88 * (gy + 0.5 + dv)) / rows;
        const spread = boxAt(final, u * final.width - 0.5, v * final.height - 0.5, rf, a);
        if (spread < flattest - 1e-9) {
          flattest = spread;
          pu = u;
          pv = v;
          best[0] = a[0]; best[1] = a[1]; best[2] = a[2];
        }
      }
      boxAt(develop, (crop.x + pu * crop.w) * develop.width - 0.5, (crop.y + pv * crop.h) * develop.height - 0.5, rd, b);
      fin.push(best[0], best[1], best[2]);
      neutral.push(b[0], b[1], b[2]);
    }
  }
  return { grid: [cols, rows], neutral, final: fin };
}

/** Align and sample one pair, ready for `fitPair`. */
export function pairSamples(
  develop: Rgba8, final: Rgba8,
  meta: Pick<StylePairSamples, 'id' | 'camera' | 'iso' | 'editor' | 'pairedBy'> & { scene?: string },
): StylePairSamples {
  const match = findCrop(develop, final);
  const s = sampleGrid(develop, final, match.crop);
  return { ...meta, crop: match.crop, alignment: Math.max(0, match.score), ...s };
}
