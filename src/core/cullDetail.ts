/**
 * InFlight V3: fine detail on the subject, measured on a larger preview than the culling measures use, for ranking the
 * frames of one burst.
 *
 * The culling measures (cullSignals.ts) run on a 512 px picture. At that size a camera-sharpened frame reads as sharp
 * almost every time, so the frames of a burst all score within a point or two and their order is noise. The camera
 * also embeds a 1,620 px JPEG (Nikon Z: in the RAW and at the end of its own JPEG), about three times the linear
 * resolution, where a slightly soft eye and a crisp one differ clearly. This measures that difference, model-free:
 *  - the subject: the RMS Laplacian (noise floor taken off) of the sharpest third of the blocks in the focus window,
 *    the part of the frame the camera's focus (or the reading beside it) says the subject is;
 *  - background clutter: the same detail in a ring around the window (as wide again on every side). Crisp twigs or
 *    grass all round the subject are clutter, not a better frame: the reading is lowered by up to half as the ring
 *    approaches the subject's own detail (a bird lost in bare branches ranks below the same bird against soft ground);
 *  - a subject cut by the frame's edge (its sharp region runs into the border) or too small to judge (its sharp region
 *    under 0.2 % of the frame) is lowered too.
 * With no window, the sharpest 3 % of the frame, with none of these (there is no subject to place).
 *
 * The number is in its own units and depends on the preview's size and the camera's sharpening, so it is only ever
 * compared between frames of one burst (cullGrouping.ts), never against a fixed threshold. Only the window, its ring
 * and a sparse sample of the frame (for the noise floor) are measured, so a 1.75 MP preview costs a fraction of a pass.
 */
import type { CullBox } from './cullSignals';

/** The long edge of the preview this is meant for (Nikon Z: 1,620 px). Larger pictures are measured as they are. */
export const DETAIL_EDGE = 1620;
/** Share of the frame's blocks averaged when there is no window. */
const PEAK_SHARE = 0.03;
/** Share of the flattest blocks whose energy is the noise floor. */
const NOISE_QUANTILE = 0.1;
/** Every this many blocks each way are measured across the whole frame, for the noise floor. */
const FLOOR_STRIDE = 3;
/** The ring around the window is this many window sizes wide on every side (and at least RING_MIN_BLOCKS blocks). */
const RING = 1;
const RING_MIN_BLOCKS = 3;
/** Clutter: the reading is multiplied by 1 - CLUTTER_WEIGHT * (ring median / subject), so by 0.5 at worst. */
const CLUTTER_WEIGHT = 0.5;
/** The subject's sharp region: blocks with at least this share of the subject's detail, joined to the window. */
const REGION_SHARE = 0.5;
/** A subject whose sharp region reaches the frame's edge is multiplied by this. */
const EDGE_CUT = 0.8;
/** Below this share of the frame the subject is too small to judge: up to SMALL_WEIGHT off, in proportion. */
const SMALL_AREA = 0.002;
const SMALL_WEIGHT = 0.3;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

export interface Rgba8Picture { width: number; height: number; data: Uint8ClampedArray }

/** What `measureDetail` saw, for tests and the calibration kit: the parts of the reading. */
export interface DetailParts { value: number; subject: number; ring: number; edge: boolean; area: number }

/**
 * Detail on the subject (see the file's comment) in `window` (fractions of the frame) or, with none, in the sharpest
 * 3 % of the frame. 0 for an empty or mismatched buffer. Never throws.
 */
export function measureDetail(rgba: Uint8ClampedArray, width: number, height: number, window?: CullBox | null): number {
  return measureDetailParts(rgba, width, height, window).value;
}

export function measureDetailParts(rgba: Uint8ClampedArray, width: number, height: number, window?: CullBox | null): DetailParts {
  const none: DetailParts = { value: 0, subject: 0, ring: 0, edge: false, area: 0 };
  const w = Math.floor(width), h = Math.floor(height);
  if (!(w > 2 && h > 2) || !rgba || rgba.length < w * h * 4) return none;
  const B = Math.max(8, Math.min(64, Math.round(Math.max(w, h) / 50)));
  const bw = Math.max(1, Math.floor(w / B)), bh = Math.max(1, Math.floor(h / B));
  const win = window && finite(window.x) && finite(window.y) && finite(window.w) && finite(window.h) && window.w > 0 && window.h > 0 ? window : null;

  // Which blocks to measure: all of them with no window; else the window and its ring, plus a sparse grid for the floor.
  const want = new Uint8Array(bw * bh);
  let roi = { x0: 0, y0: 0, x1: bw - 1, y1: bh - 1 };
  if (!win) want.fill(1);
  else {
    const padX = Math.max(RING * win.w * w, RING_MIN_BLOCKS * B), padY = Math.max(RING * win.h * h, RING_MIN_BLOCKS * B);
    roi = {
      x0: Math.min(bw - 1, Math.max(0, Math.floor((win.x * w - padX) / B))),
      y0: Math.min(bh - 1, Math.max(0, Math.floor((win.y * h - padY) / B))),
      x1: Math.max(0, Math.min(bw - 1, Math.floor(((win.x + win.w) * w + padX) / B))),
      y1: Math.max(0, Math.min(bh - 1, Math.floor(((win.y + win.h) * h + padY) / B))),
    };
    if (roi.x1 < roi.x0 || roi.y1 < roi.y0) return none;
    for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
      const inRoi = bx >= roi.x0 && bx <= roi.x1 && by >= roi.y0 && by <= roi.y1;
      if (inRoi || (bx % FLOOR_STRIDE === 1 && by % FLOOR_STRIDE === 1)) want[by * bw + bx] = 1;
    }
  }

  // Laplacian energy per wanted block (interior pixels of the picture), from luma read for the block and a 1 px margin.
  const energy = new Float64Array(bw * bh);
  const S = B + 2;
  const local = new Float32Array(S * S);
  const sampled: number[] = [];
  for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
    const bi = by * bw + bx;
    if (!want[bi]) continue;
    const x0 = bx * B - 1, y0 = by * B - 1;
    for (let j = 0; j < S; j += 1) {
      const row = Math.min(h - 1, Math.max(0, y0 + j)) * w;
      for (let i = 0; i < S; i += 1) {
        const p = (row + Math.min(w - 1, Math.max(0, x0 + i))) * 4;
        local[j * S + i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
      }
    }
    let sum = 0, n = 0;
    for (let j = 1; j <= B; j += 1) {
      const y = y0 + j;
      if (y < 1 || y >= h - 1) continue;
      for (let i = 1; i <= B; i += 1) {
        const x = x0 + i;
        if (x < 1 || x >= w - 1) continue;
        const k = j * S + i;
        const L = 4 * local[k] - local[k - 1] - local[k + 1] - local[k - S] - local[k + S];
        sum += L * L; n += 1;
      }
    }
    energy[bi] = n ? sum / n : 0;
    sampled.push(energy[bi]);
  }
  sampled.sort((a, b) => a - b);
  const floor = sampled[Math.min(sampled.length - 1, Math.floor(NOISE_QUANTILE * (sampled.length - 1)))] ?? 0;
  const detail = (e: number) => Math.sqrt(Math.max(0, e - 1.5 * floor));
  const round = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

  if (!win) {
    const top = sampled.slice(-Math.max(2, Math.ceil(sampled.length * PEAK_SHARE)));
    let sum = 0;
    for (const e of top) sum += detail(e);
    const value = round(sum / top.length);
    return { value, subject: value, ring: 0, edge: false, area: 0 };
  }

  // The subject: the sharpest third of the blocks whose centre is in the window (the block under its centre if none).
  const fx0 = win.x * w, fx1 = (win.x + win.w) * w, fy0 = win.y * h, fy1 = (win.y + win.h) * h;
  const inside = new Uint8Array(bw * bh);
  const insideList: number[] = [];
  for (let by = roi.y0; by <= roi.y1; by += 1) for (let bx = roi.x0; bx <= roi.x1; bx += 1) {
    const cx = (bx + 0.5) * B, cy = (by + 0.5) * B;
    if (cx >= fx0 && cx <= fx1 && cy >= fy0 && cy <= fy1) { inside[by * bw + bx] = 1; insideList.push(by * bw + bx); }
  }
  if (!insideList.length) {
    const bx = Math.min(roi.x1, Math.max(roi.x0, Math.floor(((win.x + win.w / 2) * w) / B)));
    const by = Math.min(roi.y1, Math.max(roi.y0, Math.floor(((win.y + win.h / 2) * h) / B)));
    inside[by * bw + bx] = 1;
    insideList.push(by * bw + bx);
  }
  const take = insideList.slice().sort((a, b) => energy[b] - energy[a]).slice(0, Math.max(1, Math.ceil(insideList.length / 3)));
  let subject = 0;
  for (const i of take) subject += detail(energy[i]);
  subject /= take.length;
  if (!(subject > 0)) return none;

  // Clutter: the median detail of the ring around the window, against the subject's.
  const ring: number[] = [];
  for (let by = roi.y0; by <= roi.y1; by += 1) for (let bx = roi.x0; bx <= roi.x1; bx += 1) if (!inside[by * bw + bx]) ring.push(detail(energy[by * bw + bx]));
  ring.sort((a, b) => a - b);
  const ringLevel = ring.length ? ring[Math.floor((ring.length - 1) / 2)] : 0;
  const clutter = 1 - CLUTTER_WEIGHT * clamp01(ringLevel / subject);

  // The subject's sharp region: grown from the window's sharpest blocks, within the ring. Cut by the frame's edge?
  const region = new Uint8Array(bw * bh);
  const queue: number[] = [];
  const cut = REGION_SHARE * subject;
  for (const i of take) if (detail(energy[i]) >= cut) { region[i] = 1; queue.push(i); }
  let blocksIn = 0, edge = false;
  while (queue.length) {
    const i = queue.pop()!;
    blocksIn += 1;
    const bx = i % bw, by = (i / bw) | 0;
    if (bx === 0 || by === 0 || bx === bw - 1 || by === bh - 1) edge = true;
    const near = [bx > roi.x0 ? i - 1 : -1, bx < roi.x1 ? i + 1 : -1, by > roi.y0 ? i - bw : -1, by < roi.y1 ? i + bw : -1];
    for (const j of near) {
      if (j < 0 || region[j] || detail(energy[j]) < cut) continue;
      region[j] = 1;
      queue.push(j);
    }
  }
  const area = (blocksIn * B * B) / (w * h);
  const small = 1 - SMALL_WEIGHT * clamp01(1 - area / SMALL_AREA);
  return { value: round(subject * clutter * (edge ? EDGE_CUT : 1) * small), subject: round(subject), ring: round(ringLevel), edge, area };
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
