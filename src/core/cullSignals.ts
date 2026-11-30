/**
 * InFlight V3: classical, model-free measurements for culling, from a small preview (<= 512 px long edge).
 *
 * Everything here is plain maths on pixels, with no DOM and no learned model. One pass over the preview gives:
 *  - sharpness of the sharpest region (block Laplacian energy, corrected for noise so grain is not "detail"),
 *  - sharpness inside the camera's focus box, when there is one,
 *  - how well the sharp region sits in the mid-tones (a well-lit subject on a dark background is good),
 *  - clipping, a noise estimate, how clearly the sharp region stands out, a difference hash and a mean colour.
 *
 * The photos are often wildlife, aircraft or people: the subject can be small and the background soft. So sharpness
 * is the mean of the top few percent of blocks (a small sharp subject still counts, one stray edge does not), and the
 * noise floor is measured on the flattest blocks only (blocks that are smooth at a coarse scale), so a textured
 * subject is never mistaken for noise and high-ISO grain is never mistaken for detail.
 */

export interface CullBox { x: number; y: number; w: number; h: number }          // fractions 0..1
export interface CullMeasures {
  peakSharpness: number; focusSharpness: number | null; exposure: number;
  clippedHighlights: number; clippedShadows: number; noise: number; separation: number;
  dhash: string; meanLab: [number, number, number];
  /**
   * Optional extra (not part of the V3 contract): mean tone 0..1 (sRGB-encoded luma) of the sharp region, so
   * `scoreCull` can tell a dark exposure from a bright one. Absent on measures stored without it; scoring then falls
   * back to the frame's mean lightness.
   */
  subjectTone?: number;
  /**
   * Optional extra (not part of the V3 contract): how much the picture varies at a coarse scale, as the standard
   * deviation (8-bit luma) of the block means once a tilted plane (a sky gradient) is taken out. Near zero for a lens
   * cap, a white card or a plain sky; large for any real subject, even a badly defocused one. With nothing sharp as
   * well, the frame is too plain to judge sharpness (V1's "flat" rule), and the reason says so instead of "soft".
   */
  coarseContrast?: number;
  /**
   * Optional extra (not part of the V3 contract): where the focus reading came from. 'box': the camera's focus box
   * itself. 'beside': the box was soft (often plain sky) and sharp detail lies just beside it, so the reading is that
   * detail (in wide-area AF a camera often puts its box on the plain sky next to a bird). 'plain': the box held nothing
   * to judge and nothing sharp lies near it, so the reading is unknown (focusSharpness null). Absent with no focus box.
   */
  focusWhere?: 'box' | 'beside' | 'plain';
  /** Optional extra: the area (fractions of the frame) the focus reading came from, for a closer look at more pixels. */
  focusWindow?: CullBox;
  /**
   * Optional extra: a panned shot. Much of the frame is streaked one way while the sharpest part is not, so the
   * streaks are left out of the sharpness and separation readings (they are intended, not a fault).
   */
  panning?: boolean;
  /**
   * Optional extra: fine detail where the photo is sharpest (the focus window when known), measured on a larger
   * preview (about 1,600 px) than the 512 px the other measures use. In its own units (RMS Laplacian at that size,
   * noise taken off), only for comparing frames of one burst, never against a fixed threshold. See cullDetail.ts.
   */
  subjectDetail?: number;
  /**
   * Optional extra: which bits of `dhash` are textured (the two cells really differ), same layout, 16 hex characters.
   * Burst splitting compares only those bits (`maskedHashDistance`), so plain sky never splits a burst on noise.
   */
  dhashMask?: string;
  /**
   * Optional extra: the exposure score this photo would have from its RAW. A dark subject is brightened by up to 1.5 EV
   * (owners of long lenses often under-expose birds against sky on purpose; the RAW holds it), unless its own shadows are
   * crushed to black. Used by scoreCull only for a RAW ({ raw: true }); a JPEG is judged as it is.
   */
  rawExposure?: number;
  /**
   * Optional extra: a failed pan. The frame is streaked one way like a panned shot (soft streaks across most of it), but
   * the part that is not streaked is not sharp either: the subject is smeared too. Its sharp reading comes from the
   * streaks' crisp edges, so scoreCull says nothing about sharpness or a focus hit (the score is unchanged).
   */
  smeared?: boolean;
}

// ---------------------------------------------------------------- tuning

/** RMS Laplacian (8-bit luma units) at which peak sharpness reads 1 - 1/e (about 0.63). */
const SHARPNESS_SCALE = 14;
/** Share of blocks averaged for the peak (at least MIN_PEAK_BLOCKS). */
const PEAK_SHARE = 0.03;
const MIN_PEAK_BLOCKS = 2;
/** A block belongs to the sharp region when its sharpness is at least this share of the peak. */
const REGION_SHARE = 0.45;
/** Below this peak (RMS Laplacian) nothing is sharp: the whole frame is the "region" for exposure. */
const REGION_MIN_PEAK = 2.5;
/** Clipped: every channel at or above / at or below these 8-bit values. */
const WHITE_CLIP = 250;
const BLACK_CLIP = 3;
/** The focus box is expanded by this share of its size on every side (AF points are small and approximate). */
const FOCUS_EXPAND = 0.25;
/**
 * A focus box is "plain" when its blocks have almost no coarse structure (8-bit luma, plane removed) and nothing in it
 * is sharp. Then the camera's box sits on sky or wall beside the subject, and the reading is taken from just beside it.
 */
const PLAIN_BOX_COARSE = 4;
/** Below this share of the frame's peak (RMS Laplacian), the focus box counts as soft. */
const SOFT_BOX_SHARE = 0.3;
/** How far beside a plain box to look, as a share of its size on every side: 1 gives a window three times the box. */
const BESIDE_PLAIN = 1;
/** The window beside the box spans at least this many blocks each way (a single AF point is smaller than a block). */
const MIN_BESIDE_BLOCKS = 5;
/** "On the background": at least this share of the frame's blocks is plain and within this OKLab distance of the box. */
const BACKGROUND_SHARE = 0.1;
const BACKGROUND_DELTA = 0.05;
/** Panning: a block is "streaked" when its gradient coherence is at least this, along the frame's main streak. */
const STREAK_COHERENCE = 0.6;
const STREAK_ANGLE = (20 * Math.PI) / 180;
/** A panned frame: at least this share of its textured blocks is streaked one way, and the sharpest part is not. */
const PANNING_SHARE = 0.35;
const PANNING_SUBJECT_COHERENCE = 0.45;
/** ... and at least this share of all its blocks (a few streaky blocks, or the soft edge of a foreground blur, are not a pan). */
const PANNING_MIN_BLOCKS = 0.2;
/**
 * ... and the subject (the sharpest blocks that are not streaks, noise-corrected RMS Laplacian at 512 px) is at least
 * this sharp: about 0.76 on the peak scale. A pan whose subject is smeared too is a failed pan, not an intended one.
 */
const PANNING_SUBJECT_SHARP = 20;
/**
 * ... and the streaks are soft: their median sharpness is at most this (and at most PANNING_STREAK_SHARE of the
 * subject's). Panning blur is soft across the streak as well; grass, reeds or ripples in focus are crisp lines.
 */
const PANNING_STREAK_SOFT = 10;
const PANNING_STREAK_SHARE = 0.35;
/**
 * ... and spread across most of the frame: in at least this share of the frame's ninths that have texture, at least
 * PANNING_REGION_SHARE of the textured blocks are streaks (a streaky patch in one corner is not a pan).
 */
const PANNING_SPREAD = 2 / 3;
const PANNING_REGION_SHARE = 0.25;
/** A beside-the-box reading must itself be this sharp (same units as PANNING_SUBJECT_SHARP), or it is not a reason. */
const BESIDE_MIN_SHARP = 16;
/** RAW: how far (EV) a dark subject may be brightened and still count as well placed; and the share of the subject's
 * pixels crushed to black above which it is not recoverable. */
const RAW_LIFT_EV = 1.5;
const RAW_CRUSHED_SHARE = 0.02;
/** Mean squared gradient (8-bit luma) for a block to count as textured when looking for streaks. */
const STREAK_MIN_GRADIENT = 6;
/** Noise sigma reported at most when too little of the frame is flat to measure it. */
const UNCERTAIN_NOISE_CAP = 3;
/** Coarse contrast (8-bit luma, see `coarseContrast`) below which a frame with nothing sharp is "too plain to judge". */
export const PLAIN_COARSE_CONTRAST = 3;
/** Peak sharpness (0..1) below which nothing in the frame counts as sharp: the same cut as REGION_MIN_PEAK. */
const PLAIN_PEAK = 1 - Math.exp(-REGION_MIN_PEAK / SHARPNESS_SCALE);

const SRGB_TO_LINEAR = (() => {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const c = i / 255;
    table[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return table;
})();

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function oklab(r: number, g: number, b: number, out: Float64Array): void {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

function blockSizeFor(w: number, h: number): number {
  const long = Math.max(w, h);
  let size = long >= 384 ? 16 : long >= 192 ? 8 : 4;
  while (size > 2 && (w < size * 2 || h < size * 2)) size /= 2;
  return size;
}

function quantile(values: readonly number[] | Float64Array, q: number): number {
  if (!values.length) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const at = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[at];
}

const EMPTY_HASH = '0000000000000000';

function neutral(): CullMeasures {
  return {
    peakSharpness: 0, focusSharpness: null, exposure: 0, clippedHighlights: 0, clippedShadows: 0, noise: 0,
    separation: 0, dhash: EMPTY_HASH, meanLab: [0, 0, 0], subjectTone: 0, coarseContrast: 0,
  };
}

/** Standard deviation of the block means after a least-squares plane a + b·x + c·y is removed. */
function residualAfterPlane(values: Float64Array, bw: number, bh: number): number {
  const n = bw * bh;
  if (n < 4) return 0;
  // Centred coordinates make the normal equations separate (the grid is symmetric about its centre).
  const cx = (bw - 1) / 2, cy = (bh - 1) / 2;
  let mean = 0, sxz = 0, syz = 0, sxx = 0, syy = 0;
  for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) mean += values[y * bw + x];
  mean /= n;
  for (let y = 0; y < bh; y += 1) {
    for (let x = 0; x < bw; x += 1) {
      const z = values[y * bw + x] - mean, u = x - cx, v = y - cy;
      sxz += u * z; syz += v * z; sxx += u * u; syy += v * v;
    }
  }
  const b = sxx ? sxz / sxx : 0, c = syy ? syz / syy : 0;
  let ss = 0;
  for (let y = 0; y < bh; y += 1) {
    for (let x = 0; x < bw; x += 1) {
      const r = values[y * bw + x] - mean - b * (x - cx) - c * (y - cy);
      ss += r * r;
    }
  }
  return Math.sqrt(ss / n);
}

/**
 * Two neighbouring cells of the hash grid whose mean luma differs by less than this (8-bit) say nothing about the
 * picture: over plain sky or a smooth wall their order is noise, and the plain difference hash flips there at random.
 */
const HASH_MIN_STEP = 3;

/**
 * 9x8 area-averaged luma, each row's eight left > right comparisons, as 16 hex characters (row-major, MSB first), and
 * a mask of the same layout with a 1 where the two cells really differ (by HASH_MIN_STEP or more): the textured part of
 * the picture, so a comparison can ignore the bits that plain sky flips at random (`maskedHashDistance`).
 */
function differenceHashes(luma: Float32Array, w: number, h: number): { hash: string; mask: string } {
  const cols = 9, rows = 8;
  const sums = new Float64Array(cols * rows);
  const counts = new Float64Array(cols * rows);
  const colOf = new Int32Array(w);
  for (let x = 0; x < w; x += 1) colOf[x] = Math.min(cols - 1, Math.floor((x * cols) / w));
  for (let y = 0; y < h; y += 1) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / h)) * cols;
    const base = y * w;
    for (let x = 0; x < w; x += 1) { sums[row + colOf[x]] += luma[base + x]; counts[row + colOf[x]] += 1; }
  }
  for (let i = 0; i < sums.length; i += 1) sums[i] = counts[i] ? sums[i] / counts[i] : 0;
  let hex = '', maskHex = '';
  for (let r = 0; r < rows; r += 1) {
    let byte = 0, maskByte = 0;
    for (let c = 0; c < 8; c += 1) {
      const left = sums[r * cols + c], right = sums[r * cols + c + 1];
      byte = (byte << 1) | (left > right ? 1 : 0);
      maskByte = (maskByte << 1) | (Math.abs(left - right) >= HASH_MIN_STEP ? 1 : 0);
    }
    hex += byte.toString(16).padStart(2, '0');
    maskHex += maskByte.toString(16).padStart(2, '0');
  }
  return { hash: hex, mask: maskHex };
}

/** Below this many bits textured in both pictures, the masked comparison cannot tell: it reads as no change. */
const MASKED_MIN_BITS = 8;

/**
 * How different two pictures are, 0..64, counting only the hash bits that are textured in both (`dhashMask`): the share
 * of those bits that differ, scaled to 64 so it reads like `dhashDistance`. A bit textured in only one picture counts
 * as half a difference (something appeared or went). Plain sky in both says nothing, so a bird against an empty sky does
 * not split its burst on noise. Too few textured bits to tell: 0. Anything malformed: 64.
 */
export function maskedHashDistance(a: string, aMask: string, b: string, bMask: string): number {
  if ([a, aMask, b, bMask].some((s) => typeof s !== 'string' || s.length !== 16)) return 64;
  let both = 0, differ = 0, one = 0;
  for (let i = 0; i < 16; i += 1) {
    const va = HEX_VALUE[a.charCodeAt(i)] ?? -1, vb = HEX_VALUE[b.charCodeAt(i)] ?? -1;
    const ma = HEX_VALUE[aMask.charCodeAt(i)] ?? -1, mb = HEX_VALUE[bMask.charCodeAt(i)] ?? -1;
    if (va < 0 || vb < 0 || ma < 0 || mb < 0) return 64;
    both += POPCOUNT4[ma & mb];
    differ += POPCOUNT4[(va ^ vb) & ma & mb];
    one += POPCOUNT4[ma ^ mb];
  }
  const weight = both + one / 2;
  if (weight < MASKED_MIN_BITS) return 0;
  return (64 * (differ + one / 4)) / weight;
}

const POPCOUNT4 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/** Hamming distance between two 16-hex-character difference hashes, 0..64. Anything malformed counts as 64. */
export function dhashDistance(a: string, b: string): number {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== 16 || b.length !== 16) return 64;
  // A table lookup per hex digit rather than parseInt (the grouping compares hashes thousands of times per import).
  let distance = 0;
  for (let i = 0; i < 16; i += 1) {
    const ca = a.charCodeAt(i), cb = b.charCodeAt(i);
    const x = ca < 128 ? HEX_VALUE[ca] : -1, y = cb < 128 ? HEX_VALUE[cb] : -1;
    if (x < 0 || y < 0) return 64;
    distance += POPCOUNT4[x ^ y];
  }
  return distance;
}

/** Hex digit value by character code (0-9, a-f, A-F), -1 otherwise: the same digits parseInt(…, 16) accepts. */
const HEX_VALUE: Int8Array = (() => {
  const table = new Int8Array(128).fill(-1);
  for (let d = 0; d < 10; d += 1) table[48 + d] = d;
  for (let d = 0; d < 6; d += 1) { table[97 + d] = 10 + d; table[65 + d] = 10 + d; }
  return table;
})();

/**
 * Measure one preview (RGBA, row-major). `focusBox` is the camera's AF area as fractions of the frame, when known.
 * Alpha is ignored. Never throws on odd input: an empty or mismatched buffer gives neutral measures.
 */
export function measureForCull(rgba: Uint8ClampedArray, width: number, height: number, focusBox?: CullBox | null): CullMeasures {
  const w = Math.floor(width), h = Math.floor(height);
  if (!(w > 0 && h > 0) || !rgba || rgba.length < w * h * 4) return neutral();
  const n = w * h;
  const B = blockSizeFor(w, h);
  const bw = Math.max(1, Math.floor(w / B)), bh = Math.max(1, Math.floor(h / B));
  const blocks = bw * bh;
  const inGridW = Math.min(w, bw * B), inGridH = Math.min(h, bh * B);
  const C = Math.max(1, B / 4); // coarse cell size: 4x4 cells per block

  // ---- pass 1: luma, clipping, colour
  const luma = new Float32Array(n);
  const blockLuma = new Float64Array(blocks);
  const blockWhite = new Float64Array(blocks);
  const blockClipped = new Float64Array(blocks);
  const blockLab = new Float64Array(blocks * 3);
  const blockLabCount = new Float64Array(blocks);
  const cells = new Float64Array(blocks * 16);
  let white = 0, black = 0;
  const lab = new Float64Array(3);
  let labL = 0, labA = 0, labB = 0, labN = 0;
  for (let y = 0; y < h; y += 1) {
    const inY = y < inGridH;
    const by = inY ? (y / B) | 0 : -1;
    const cy = inY ? (((y - by * B) / C) | 0) : 0;
    const sampleRow = (y & 3) === 1; // colour from every 4th pixel each way is plenty for a mean
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      luma[y * w + x] = Y;
      const isWhite = r >= WHITE_CLIP && g >= WHITE_CLIP && b >= WHITE_CLIP;
      const isBlack = !isWhite && r <= BLACK_CLIP && g <= BLACK_CLIP && b <= BLACK_CLIP;
      if (isWhite) white += 1;
      else if (isBlack) black += 1;
      const inBlock = inY && x < inGridW;
      let bi = -1;
      if (inBlock) {
        const bx = (x / B) | 0;
        bi = by * bw + bx;
        blockLuma[bi] += Y;
        if (isWhite) blockWhite[bi] += 1;
        if (isWhite || isBlack) blockClipped[bi] += 1;
        cells[bi * 16 + cy * 4 + (((x - bx * B) / C) | 0)] += Y;
      }
      if (sampleRow && (x & 3) === 1) {
        oklab(SRGB_TO_LINEAR[r], SRGB_TO_LINEAR[g], SRGB_TO_LINEAR[b], lab);
        labL += lab[0]; labA += lab[1]; labB += lab[2]; labN += 1;
        if (bi >= 0) {
          blockLab[bi * 3] += lab[0]; blockLab[bi * 3 + 1] += lab[1]; blockLab[bi * 3 + 2] += lab[2];
          blockLabCount[bi] += 1;
        }
      }
    }
  }
  const perBlock = B * B;
  const perCell = C * C;
  for (let i = 0; i < blocks; i += 1) { blockLuma[i] /= perBlock; blockWhite[i] /= perBlock; blockClipped[i] /= perBlock; }
  const coarseContrast = residualAfterPlane(blockLuma, bw, bh);

  // ---- pass 2: Laplacian energy per block (4-neighbour, interior pixels)
  const energy = new Float64Array(blocks);
  const energyCount = new Float64Array(blocks);
  const yEnd = Math.min(h - 1, inGridH);
  const xEnd = Math.min(w - 1, inGridW);
  for (let y = 1; y < yEnd; y += 1) {
    const rowBlock = ((y / B) | 0) * bw;
    const base = y * w;
    for (let x = 1; x < xEnd; x += 1) {
      const i = base + x;
      const L = 4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - w] - luma[i + w];
      const bi = rowBlock + ((x / B) | 0);
      energy[bi] += L * L;
      energyCount[bi] += 1;
    }
  }
  for (let i = 0; i < blocks; i += 1) energy[i] = energyCount[i] ? energy[i] / energyCount[i] : 0;

  // ---- noise: Laplacian energy of the flattest blocks (smooth at a coarse scale once a plane is removed)
  // A block is "flat" when its 4x4 coarse cells, after removing a tilted plane (sky gradients), vary far less than
  // its fine detail would predict for texture. For white noise the coarse std is about sigma / C.
  const ratioLimit = Math.min(0.8, 1.6 / C);
  const flat: number[] = [];
  const usable: number[] = [];
  const blockCoarse = new Float64Array(blocks);
  for (let i = 0; i < blocks; i += 1) {
    let mean = 0;
    for (let k = 0; k < 16; k += 1) mean += cells[i * 16 + k];
    mean /= 16 * perCell;
    let su = 0, sv = 0;
    for (let k = 0; k < 16; k += 1) {
      const c = cells[i * 16 + k] / perCell - mean;
      su += c * ((k & 3) - 1.5);
      sv += c * ((k >> 2) - 1.5);
    }
    const au = su / 20, av = sv / 20;
    let ss = 0;
    for (let k = 0; k < 16; k += 1) {
      const res = cells[i * 16 + k] / perCell - mean - au * ((k & 3) - 1.5) - av * ((k >> 2) - 1.5);
      ss += res * res;
    }
    const coarse = Math.sqrt(ss / 13);
    blockCoarse[i] = coarse;
    // Clipped pixels carry no noise; a block that is mostly clipped says nothing about it.
    if (blockClipped[i] > 0.25) continue;
    usable.push(energy[i]);
    const fine = Math.sqrt(energy[i] / 20);
    if (coarse <= 0.6 || coarse <= ratioLimit * fine) flat.push(energy[i]);
  }
  let noiseEnergy: number;
  // Noise is everywhere, texture is local: the lower part of the flat blocks is the noise floor. With too few flat or
  // usable blocks to tell (a frame that is all texture, or all clipped but the subject), correct only a little.
  let noise: number;
  if (flat.length >= Math.max(3, Math.ceil(blocks * 0.02)) && usable.length >= blocks * 0.1) {
    noiseEnergy = quantile(flat, 0.2);
    noise = Math.sqrt(noiseEnergy / 20);
  } else {
    // Cannot tell noise from texture here: a light correction, and a modest noise figure rather than a guess.
    noiseEnergy = 0.5 * quantile(usable.length ? usable : Array.from(energy), 0.05);
    noise = Math.min(UNCERTAIN_NOISE_CAP, Math.sqrt(noiseEnergy / 20));
  }

  // ---- sharpness per block, noise-corrected. The margin covers the sampling spread of a noise-only block.
  const margin = 1 + (4.5 * Math.sqrt(6)) / B;
  const sharp = new Float64Array(blocks);
  for (let i = 0; i < blocks; i += 1) sharp[i] = Math.sqrt(Math.max(0, energy[i] - margin * noiseEnergy));

  // ---- panning: a structure tensor per block; streaked blocks share one direction and run strongly one way.
  // A panned shot only when (1) much of the frame is streaked one way, spread across most of it, (2) the streaks are
  // soft (intended blur: grass, reeds or ripples in focus are crisp lines, not a pan) and (3) the subject, the sharpest
  // part that is not streaked, is itself sharp (a failed pan, the subject smeared too, is not excused).
  const streak = streakedBlocks(luma, w, h, B, bw, bh);
  let panning = false;
  // A failed pan: streaked like a pan, but what is not streaked is not sharp either (the subject is smeared too).
  let smeared = false;
  if (streak.share >= PANNING_SHARE && streak.count >= Math.max(8, blocks * PANNING_MIN_BLOCKS)) {
    // The sharpest textured blocks that are not streaks must be ordinary detail (not one-way): the subject itself.
    const others = Array.from({ length: blocks }, (_, i) => i).filter((i) => streak.textured[i] && !streak.flag[i]).sort((a, b) => sharp[b] - sharp[a]);
    const top = others.slice(0, Math.max(MIN_PEAK_BLOCKS, Math.ceil(blocks * PEAK_SHARE)));
    const coherence = quantile(top.map((i) => streak.coherence[i]), 0.5);
    const subject = top.length ? meanOfTop(top, sharp, top.length) : 0;
    const streaks: number[] = [];
    for (let i = 0; i < blocks; i += 1) if (streak.flag[i]) streaks.push(sharp[i]);
    const streakSharpness = quantile(streaks, 0.5);
    panning = top.length >= MIN_PEAK_BLOCKS && coherence < PANNING_SUBJECT_COHERENCE
      && subject >= PANNING_SUBJECT_SHARP
      && streakSharpness <= Math.min(PANNING_STREAK_SOFT, PANNING_STREAK_SHARE * subject)
      && streaksSpread(streak, bw, bh);
    smeared = !panning && subject < PANNING_SUBJECT_SHARP && streakSharpness <= PANNING_STREAK_SOFT && streaksSpread(streak, bw, bh);
  }
  // In a panned frame the streaks are crisp across their length but are intended blur: they never count as detail.
  const counts = (i: number) => !(panning && streak.flag[i]);
  const order = Array.from({ length: blocks }, (_, i) => i).filter(counts).sort((a, b) => sharp[b] - sharp[a]);
  const topCount = Math.min(order.length, Math.max(MIN_PEAK_BLOCKS, Math.ceil(blocks * PEAK_SHARE)));
  let peakRaw = 0;
  for (let k = 0; k < topCount; k += 1) peakRaw += sharp[order[k]];
  peakRaw /= topCount;
  const toUnit = (s: number) => 1 - Math.exp(-s / SHARPNESS_SCALE);
  const peakSharpness = toUnit(peakRaw);

  // ---- focus box: blocks whose centre is inside the expanded box (or the block under its centre)
  let focusSharpness: number | null = null;
  let focusWhere: CullMeasures['focusWhere'];
  let focusWindow: CullBox | undefined;
  if (focusBox && finite(focusBox.x) && finite(focusBox.y) && finite(focusBox.w) && finite(focusBox.h) && focusBox.w > 0 && focusBox.h > 0) {
    const blocksIn = (pad: number, padY = pad): number[] => {
      const fx0 = (focusBox.x - focusBox.w * pad) * w, fx1 = (focusBox.x + focusBox.w * (1 + pad)) * w;
      const fy0 = (focusBox.y - focusBox.h * padY) * h, fy1 = (focusBox.y + focusBox.h * (1 + padY)) * h;
      const found: number[] = [];
      for (let by = 0; by < bh; by += 1) {
        const cy = (by + 0.5) * B;
        if (cy < fy0 || cy > fy1) continue;
        for (let bx = 0; bx < bw; bx += 1) {
          const cx = (bx + 0.5) * B;
          if (cx >= fx0 && cx <= fx1) found.push(by * bw + bx);
        }
      }
      return found;
    };
    const labOf = (list: readonly number[]): [number, number, number] | null => {
      let l = 0, a = 0, b = 0, n = 0;
      for (const i of list) { l += blockLab[i * 3]; a += blockLab[i * 3 + 1]; b += blockLab[i * 3 + 2]; n += blockLabCount[i]; }
      return n ? [l / n, a / n, b / n] : null;
    };
    /** Enough plain blocks away from the box (outside `window`) share the box's colour: it sits on the background. */
    const onBackground = (box: readonly number[], window: readonly number[]): boolean => {
      const lab = labOf(box);
      if (!lab) return false;
      const near = new Set(window);
      let alike = 0;
      for (let i = 0; i < blocks; i += 1) {
        if (near.has(i) || blockCoarse[i] >= PLAIN_BOX_COARSE || sharp[i] >= SOFT_BOX_SHARE * peakRaw) continue;
        const own = labOf([i]);
        if (own && Math.hypot(own[0] - lab[0], own[1] - lab[1], own[2] - lab[2]) <= BACKGROUND_DELTA) alike += 1;
      }
      return alike >= Math.max(4, blocks * BACKGROUND_SHARE);
    };
    const inside = blocksIn(FOCUS_EXPAND);
    if (!inside.length) {
      const cx = (focusBox.x + focusBox.w / 2) * w, cy = (focusBox.y + focusBox.h / 2) * h;
      if (cx >= 0 && cy >= 0 && cx < w && cy < h) {
        const bx = Math.min(bw - 1, (cx / B) | 0), by = Math.min(bh - 1, (cy / B) | 0);
        inside.push(by * bw + bx);
      }
    }
    if (inside.length) {
      // The box holds subject and some background: the sharpest third of it is the subject's focus.
      const take = Math.max(1, Math.ceil(inside.length / 3));
      const streaks = inside.filter((i) => !counts(i));
      const own = inside.filter(counts);
      const boxRead = meanOfTop(own, sharp, take);
      const boxSoft = boxRead < SOFT_BOX_SHARE * peakRaw;
      // The search window: three times the box, and at least MIN_BESIDE_BLOCKS blocks each way (a single AF point is
      // smaller than one block at this size).
      const padFor = (size: number) => Math.max(BESIDE_PLAIN, ((MIN_BESIDE_BLOCKS * B) / Math.max(1, size) - 1) / 2);
      const window = blocksIn(padFor(focusBox.w * w), padFor(focusBox.h * h));
      // Plain: at least half the box has no coarse structure, or is the panned streaks. On the background: the box is
      // mostly streaks, or it has the tone and colour of plain background elsewhere in the frame (sky, wall, soft
      // bokeh). A defocused subject is smooth too, but it differs from the background around it: that stays a miss.
      const plainCount = streaks.length + own.filter((i) => blockCoarse[i] < PLAIN_BOX_COARSE).length;
      const smooth = own.filter((i) => blockCoarse[i] < PLAIN_BOX_COARSE);
      const boxPlain = boxSoft && plainCount * 2 >= inside.length
        && (streaks.length * 2 >= inside.length || (smooth.length > 0 && onBackground(smooth, window)));
      focusWhere = 'box';
      focusSharpness = toUnit(boxRead);
      focusWindow = expandBox(focusBox, FOCUS_EXPAND);
      if (boxPlain && peakRaw >= REGION_MIN_PEAK) {
        // The box sits on plain sky or wall. Before calling the focus missed, look just beside it: detail there that
        // belongs to the frame's sharpest part is the reading (said as "beside the focus area", never as the subject).
        // A soft box that does hold structure (a defocused bird, back-focus onto leaves) is a real miss: not searched.
        const near = window.filter(counts).sort((a, b) => sharp[b] - sharp[a]);
        const chosen = near.slice(0, take);
        const besideRead = meanOfTop(chosen, sharp, take);
        if (chosen.length && sharp[chosen[0]] >= REGION_SHARE * peakRaw && besideRead >= BESIDE_MIN_SHARP) {
          focusWhere = 'beside';
          focusSharpness = toUnit(besideRead);
          focusWindow = boundsOf(chosen, bw, B, w, h);
        } else if (chosen.length && sharp[chosen[0]] >= REGION_SHARE * peakRaw) {
          // Something lies beside the box, but it is soft too (a smeared subject, a failed pan): no excuse. The box's
          // own reading stands, a soft one, as it would for any missed focus.
        } else {
          // A plain box with nothing sharp near it: there is nothing to judge the focus on. Unknown, not "missed".
          focusWhere = 'plain';
          focusSharpness = null;
          focusWindow = undefined;
        }
      }
    }
  }

  // ---- the sharp region, its tone and how it stands out
  const region = new Uint8Array(blocks);
  let regionCount = 0;
  if (peakRaw >= REGION_MIN_PEAK) {
    const cut = REGION_SHARE * peakRaw;
    for (let i = 0; i < blocks; i += 1) if (counts(i) && sharp[i] >= cut) { region[i] = 1; regionCount += 1; }
  }
  if (regionCount === 0) { region.fill(1); regionCount = blocks; }

  let tone = 0, regionWhite = 0, regionBlack = 0, regionSharp = 0, restSharp = 0, restCount = 0;
  const regionLab = [0, 0, 0], restLab = [0, 0, 0];
  let regionLabN = 0, restLabN = 0;
  for (let i = 0; i < blocks; i += 1) {
    if (region[i]) {
      tone += blockLuma[i]; regionWhite += blockWhite[i]; regionBlack += blockClipped[i] - blockWhite[i]; regionSharp += sharp[i];
      regionLab[0] += blockLab[i * 3]; regionLab[1] += blockLab[i * 3 + 1]; regionLab[2] += blockLab[i * 3 + 2];
      regionLabN += blockLabCount[i];
    } else if (counts(i)) {
      restSharp += sharp[i]; restCount += 1;
      restLab[0] += blockLab[i * 3]; restLab[1] += blockLab[i * 3 + 1]; restLab[2] += blockLab[i * 3 + 2];
      restLabN += blockLabCount[i];
    }
  }
  tone = tone / regionCount / 255;
  regionWhite /= regionCount;
  regionBlack /= regionCount;
  regionSharp /= regionCount;

  const clippedHighlights = white / n;
  const clippedShadows = black / n;

  // Exposure: the sharp region's tone in the mid-tones scores 1; a well-lit subject on a dark ground is fine.
  let placement: number;
  if (tone < 0.22) placement = clamp01((tone - 0.03) / 0.19);
  else if (tone > 0.7) placement = clamp01((0.95 - tone) / 0.25);
  else placement = 1;
  const highlightFactor = (1 - Math.min(0.6, regionWhite * 2)) * (1 - Math.min(0.4, clippedHighlights * 1.2));
  const exposure = clamp01(placement * highlightFactor);
  // From a RAW, a dark subject is recoverable: brightened by up to RAW_LIFT_EV (as far as it needs to reach the
  // mid-tones), it is placed as it would be. Not when the subject's own shadows are crushed to black: those are gone.
  let rawExposure = exposure;
  if (tone < 0.22 && regionBlack <= RAW_CRUSHED_SHARE) {
    const linear = tone <= 0.04045 ? tone / 12.92 : ((tone + 0.055) / 1.055) ** 2.4;
    const lifted = Math.min(linear * 2 ** RAW_LIFT_EV, 0.0409); // sRGB 0.22: the mid-tones start
    const liftedTone = lifted <= 0.0031308 ? lifted * 12.92 : 1.055 * lifted ** (1 / 2.4) - 0.055;
    rawExposure = Math.max(exposure, clamp01(clamp01((liftedTone - 0.03) / 0.19) * highlightFactor));
  }

  // Separation: how much sharper the region is than the rest, plus how different its colour is.
  let separation = 0;
  if (restCount > 0 && regionCount < blocks) {
    const restMean = restSharp / restCount;
    const ratio = regionSharp / Math.max(restMean, 0.3 + 0.02 * regionSharp);
    let sepSharp = clamp01(Math.log2(Math.max(1, ratio)) / 3.5 - 0.15);
    const coverage = regionCount / blocks;
    if (coverage > 0.5) sepSharp *= clamp01(1 - (coverage - 0.5) * 2);
    let sepColour = 0;
    if (regionLabN > 0 && restLabN > 0) {
      const dL = regionLab[0] / regionLabN - restLab[0] / restLabN;
      const da = regionLab[1] / regionLabN - restLab[1] / restLabN;
      const db = regionLab[2] / regionLabN - restLab[2] / restLabN;
      sepColour = clamp01(Math.sqrt(dL * dL + da * da + db * db) / 0.2);
    }
    separation = clamp01((0.75 * sepSharp + 0.25 * sepColour) * Math.min(1, peakSharpness / 0.35));
  }

  const meanLab: [number, number, number] = labN ? [labL / labN, labA / labN, labB / labN] : [0, 0, 0];
  const hashes = differenceHashes(luma, w, h);

  return {
    peakSharpness, focusSharpness, exposure, clippedHighlights, clippedShadows, noise, separation,
    dhash: hashes.hash, dhashMask: hashes.mask, meanLab, subjectTone: tone, coarseContrast, rawExposure,
    ...(focusWhere ? { focusWhere } : {}), ...(focusWindow ? { focusWindow } : {}), ...(panning ? { panning } : {}), ...(smeared ? { smeared } : {}),
  };
}

/** Mean of the `take` largest values at these indices (all of them when fewer). */
function meanOfTop(indices: readonly number[], values: Float64Array, take: number): number {
  if (!indices.length) return 0;
  const sorted = indices.map((i) => values[i]).sort((a, b) => b - a);
  const n = Math.max(1, Math.min(take, sorted.length));
  let sum = 0;
  for (let k = 0; k < n; k += 1) sum += sorted[k];
  return sum / n;
}

function expandBox(box: CullBox, pad: number): CullBox {
  const x0 = clamp01(box.x - box.w * pad), y0 = clamp01(box.y - box.h * pad);
  const x1 = clamp01(box.x + box.w * (1 + pad)), y1 = clamp01(box.y + box.h * (1 + pad));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** The blocks' bounding box, one block wider on every side, as fractions of the frame. */
function boundsOf(indices: readonly number[], bw: number, B: number, w: number, h: number): CullBox {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of indices) {
    const bx = i % bw, by = (i / bw) | 0;
    x0 = Math.min(x0, bx - 1); y0 = Math.min(y0, by - 1); x1 = Math.max(x1, bx + 2); y1 = Math.max(y1, by + 2);
  }
  const fx0 = clamp01((x0 * B) / w), fy0 = clamp01((y0 * B) / h), fx1 = clamp01((x1 * B) / w), fy1 = clamp01((y1 * B) / h);
  return { x: fx0, y: fy0, w: fx1 - fx0, h: fy1 - fy0 };
}

/** The streaks reach across most of the frame: enough of its ninths (those with texture) are largely streaks. */
function streaksSpread(streak: { flag: Uint8Array; textured: Uint8Array }, bw: number, bh: number): boolean {
  const textured = new Array<number>(9).fill(0), streaked = new Array<number>(9).fill(0);
  for (let by = 0; by < bh; by += 1) {
    for (let bx = 0; bx < bw; bx += 1) {
      const i = by * bw + bx;
      if (!streak.textured[i]) continue;
      const r = Math.min(2, Math.floor((bx * 3) / bw)) + 3 * Math.min(2, Math.floor((by * 3) / bh));
      textured[r] += 1;
      if (streak.flag[i]) streaked[r] += 1;
    }
  }
  let regions = 0, streaky = 0;
  for (let r = 0; r < 9; r += 1) {
    if (textured[r] < 4) continue;
    regions += 1;
    if (streaked[r] >= PANNING_REGION_SHARE * textured[r]) streaky += 1;
  }
  return regions >= 3 && streaky >= PANNING_SPREAD * regions;
}

/**
 * Blocks whose gradients run one way (a structure tensor per block: coherence near 1 for streaks, near 0 for ordinary
 * detail or noise) along the frame's main streak direction (within 20 degrees), and their share of the textured blocks.
 */
function streakedBlocks(luma: Float32Array, w: number, h: number, B: number, bw: number, bh: number): { flag: Uint8Array; coherence: Float64Array; textured: Uint8Array; share: number; count: number } {
  const blocks = bw * bh;
  const coherence = new Float64Array(blocks);
  const angle = new Float64Array(blocks);
  const textured = new Uint8Array(blocks);
  let sumC = 0, sumS = 0, texturedCount = 0;
  for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
    let jxx = 0, jyy = 0, jxy = 0, n = 0;
    const yEnd = Math.min(h - 1, (by + 1) * B), xEnd = Math.min(w - 1, (bx + 1) * B);
    for (let y = Math.max(1, by * B); y < yEnd; y += 1) {
      const base = y * w;
      for (let x = Math.max(1, bx * B); x < xEnd; x += 1) {
        const i = base + x;
        const gx = luma[i + 1] - luma[i - 1], gy = luma[i + w] - luma[i - w];
        jxx += gx * gx; jyy += gy * gy; jxy += gx * gy; n += 1;
      }
    }
    const i = by * bw + bx;
    const trace = jxx + jyy;
    if (!n || trace / n < STREAK_MIN_GRADIENT) continue;
    textured[i] = 1; texturedCount += 1;
    coherence[i] = Math.sqrt((jxx - jyy) ** 2 + 4 * jxy * jxy) / trace;
    angle[i] = Math.atan2(2 * jxy, jxx - jyy); // twice the main gradient's angle
    if (coherence[i] >= STREAK_COHERENCE) { sumC += Math.cos(angle[i]); sumS += Math.sin(angle[i]); }
  }
  const flag = new Uint8Array(blocks);
  if (!texturedCount || (sumC === 0 && sumS === 0)) return { flag, coherence, textured, share: 0, count: 0 };
  const main = Math.atan2(sumS, sumC);
  let streaked = 0;
  for (let i = 0; i < blocks; i += 1) {
    if (!textured[i] || coherence[i] < STREAK_COHERENCE) continue;
    let d = Math.abs(angle[i] - main) % (2 * Math.PI);
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d / 2 <= STREAK_ANGLE) { flag[i] = 1; streaked += 1; }
  }
  return { flag, coherence, textured, share: streaked / texturedCount, count: streaked };
}

// ---------------------------------------------------------------- scoring

/** Noise sigma (8-bit, preview scale) a photo at this ISO may show before it counts against it. */
function allowedNoise(iso?: number): number {
  if (!finite(iso) || iso <= 0) return 3.5;
  return 2.5 + 1.1 * Math.log2(Math.max(1, iso / 800));
}

/**
 * A 0..100 score for ranking, with the reasons behind it as `v3` i18n keys, most telling first. Sharpness dominates;
 * a focus box that is soft while something else is sharp costs a lot; exposure, clipping, noise for the ISO and how
 * clearly the subject stands out adjust it. A suggestion only: the person decides.
 */
export function scoreCull(m: CullMeasures, iso?: number, options: { raw?: boolean } = {}): { score: number; reasons: string[] } {
  const peak = clamp01(finite(m.peakSharpness) ? m.peakSharpness : 0);
  const focus = m.focusSharpness === null || m.focusSharpness === undefined || !finite(m.focusSharpness) ? null : clamp01(m.focusSharpness);
  // Read beside the box: the reading counts, but it is neither a "hit" (the camera's box was not on it) nor a "miss".
  const beside = m.focusWhere === 'beside';
  const asShot = clamp01(finite(m.exposure) ? m.exposure : 0);
  // A RAW: a dark subject that its RAW can brighten (rawExposure) costs little or nothing. A JPEG is judged as it is.
  const exposure = options.raw === true && finite(m.rawExposure) ? Math.max(asShot, clamp01(m.rawExposure)) : asShot;
  const recovered = exposure > asShot + 0.01;
  // A failed pan (smeared): its sharp reading is the streaks' edges. The points stand; nothing is said about sharpness.
  const sharpWords = m.smeared !== true;
  const clipH = clamp01(finite(m.clippedHighlights) ? m.clippedHighlights : 0);
  const clipS = clamp01(finite(m.clippedShadows) ? m.clippedShadows : 0);
  const noise = finite(m.noise) ? Math.max(0, m.noise) : 0;
  const separation = clamp01(finite(m.separation) ? m.separation : 0);

  const notes: { key: string; weight: number }[] = [];

  // Sharpness (dominant). With a focus box, the subject's sharpness is what the camera focused on.
  let effective = peak;
  let focusHit = false, focusMissed = false;
  if (focus !== null) {
    focusMissed = !beside && focus < 0.35 && peak - focus > 0.25;
    focusHit = !beside && focus >= 0.5 && focus >= 0.6 * peak;
    effective = focusMissed ? 0.5 * focus + 0.2 * peak : 0.6 * Math.max(focus, 0.85 * peak) + 0.4 * peak;
    effective = Math.min(effective, Math.max(peak, focus));
  }
  // A gentle S-curve: soft frames fall away quickly, very sharp frames do not run away with the score.
  const sharpPoints = 55 * clamp01(effective < 0.6 ? (effective / 0.6) ** 1.3 * 0.82 : 0.82 + (effective - 0.6) * 0.45);
  // "The subject" only when the camera's focus box says where the subject is. Without it the sharpest blocks may be a
  // branch or the background, so the words stay about the photo, never a subject that was not found.
  const knownSubject = focus !== null && !beside;
  // V1's "flat" rule: a frame with nothing sharp and almost no coarse structure either (a lens cap, a white card, a
  // plain sky, a failed preview) is not "soft"; there is simply nothing to judge. Same score, honest words.
  const plain = finite(m.coarseContrast) && m.coarseContrast < PLAIN_COARSE_CONTRAST && peak < PLAIN_PEAK;
  if (effective >= 0.6) { if (sharpWords) notes.push({ key: beside ? 'reasonSharpBesideFocus' : knownSubject ? 'reasonSharpSubject' : 'reasonSharpSomewhere', weight: sharpPoints }); }
  else if (effective < 0.35) notes.push({ key: plain ? 'reasonTooPlain' : 'reasonSoft', weight: -(55 - sharpPoints) });

  let focusPoints = 0;
  if (focusHit) { focusPoints = 5; if (sharpWords) notes.push({ key: 'reasonFocusHit', weight: 12 }); }
  else if (focusMissed) { focusPoints = -8; notes.push({ key: 'reasonFocusMissed', weight: -30 }); }

  // Exposure.
  const exposurePoints = 20 * exposure;
  // Recovered from the RAW: no words either way (the preview is dark, the RAW is not a fault).
  if (exposure >= 0.75 && clipH < 0.03) { if (!recovered) notes.push({ key: 'reasonWellExposed', weight: exposurePoints * 0.5 }); }
  else if (exposure < 0.5) {
    const tone = finite(m.subjectTone) ? m.subjectTone : null;
    const light = finite(m.meanLab?.[0]) ? m.meanLab[0] : 0.6;
    // A mid-toned subject with a poor exposure score lost it to clipping, which has its own reason.
    const fromClipping = tone !== null && tone >= 0.22 && tone <= 0.7;
    const dark = tone !== null ? tone < 0.46 : light < 0.55;
    const subjectWords = knownSubject && tone !== null;
    const key = dark ? (subjectWords ? 'reasonDark' : 'reasonFrameDark') : (subjectWords ? 'reasonBright' : 'reasonFrameBright');
    if (!fromClipping) notes.push({ key, weight: -(20 - exposurePoints) });
  }

  // Clipping: blown highlights (skies, white plumage) cost most; deep black backgrounds very little.
  const clipPoints = Math.min(15, clipH * 60) + Math.min(5, Math.max(0, clipS - 0.25) * 12);
  if (clipH >= 0.03) notes.push({ key: 'reasonClipped', weight: -Math.max(4, clipPoints) });

  // Noise, relative to what the ISO leads one to expect.
  const over = noise - allowedNoise(iso);
  const noisePoints = 10 * clamp01(over / 4);
  if (over > 0.75) notes.push({ key: 'reasonNoisy', weight: -Math.max(3, noisePoints) });

  // Separation.
  const separationPoints = 15 * separation;
  if (separation >= 0.5 && effective >= 0.45) notes.push({ key: 'reasonStandsOut', weight: separationPoints * 0.6 });

  // A panned shot: said, so a streaked background is not read as a fault. No points either way.
  if (m.panning === true && effective >= 0.45 && sharpWords) notes.push({ key: 'reasonPanning', weight: 1 });

  const raw = 5 + sharpPoints + focusPoints + exposurePoints + separationPoints - clipPoints - noisePoints;
  const score = Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
  notes.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  return { score, reasons: notes.map((note) => note.key) };
}
