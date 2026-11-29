/**
 * InFlight V4: what a picture looks like, measured from a small preview of the edited result (RGBA, ~256 to 512 px).
 * Feeds the one helper (helperSuggestions.ts) and the on-photo overlays (clipping, focus, colour vision).
 * Pure classical maths: no DOM, no model. Every number is something a person can check on the picture.
 */
import { srgbToOklab as toOklab } from '../develop/colour';

export interface LookInput {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  /** Subject weights 0..1 per pixel at the same size, when the classical subject finder found one. */
  subject?: Float32Array | null;
}

export interface PhotoLook {
  width: number;
  height: number;
  /** OKLab lightness: mean, 2nd and 98th percentile (0..1). */
  meanL: number;
  lowL: number;
  highL: number;
  /** Share of pixels with any channel at 255 / every channel at or below 3. */
  clippedHighlights: number;
  clippedShadows: number;
  /** Mean lightness of the subject and of the rest, when there is a subject covering at least 1%. */
  subjectL: number | null;
  backgroundL: number | null;
  /** Subject centre and share of the frame (0..1), when there is a subject. */
  subjectCentre: { x: number; y: number } | null;
  subjectShare: number;
  /** Mean OKLab a and b of near-neutral mid-tone pixels (a colour cast), and how many there were (share). */
  neutralCast: { a: number; b: number; share: number };
  /** Per-pixel flags for the overlays: 1 = highlight clipped, 2 = shadow clipped. */
  clipMap: Uint8Array;
  /** Local sharpness per block (0..1, relative to the sharpest block), `blocksX` × `blocksY`. */
  sharpness: Float32Array;
  blocksX: number;
  blocksY: number;
}

const BLOCK = 16;

export function measureLook({ data, width, height, subject }: LookInput): PhotoLook {
  const n = width * height;
  const L = new Float32Array(n);
  const clipMap = new Uint8Array(n);
  const hist = new Uint32Array(256);
  let sum = 0, hi = 0, lo = 0;
  let sw = 0, sL = 0, bw = 0, bL = 0, sx = 0, sy = 0;
  let castA = 0, castB = 0, castN = 0;
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const [l, oa, ob] = toOklab(r, g, b);
    L[i] = l;
    sum += l;
    hist[Math.min(255, Math.max(0, Math.round(l * 255)))] += 1;
    if (r >= 255 || g >= 255 || b >= 255) { clipMap[i] = 1; hi += 1; }
    else if (r <= 3 && g <= 3 && b <= 3) { clipMap[i] = 2; lo += 1; }
    if (l > 0.35 && l < 0.85 && Math.hypot(oa, ob) < 0.04) { castA += oa; castB += ob; castN += 1; }
    const w = subject ? subject[i] : 0;
    sw += w; sL += w * l; bw += 1 - w; bL += (1 - w) * l;
    sx += w * (i % width); sy += w * Math.floor(i / width);
  }
  const percentile = (p: number) => {
    const target = p * n;
    let seen = 0;
    for (let v = 0; v < 256; v += 1) { seen += hist[v]; if (seen >= target) return v / 255; }
    return 1;
  };

  // Local sharpness: mean absolute Laplacian per block, relative to the sharpest block.
  const blocksX = Math.max(1, Math.floor(width / BLOCK));
  const blocksY = Math.max(1, Math.floor(height / BLOCK));
  const sharpness = new Float32Array(blocksX * blocksY);
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      let e = 0, count = 0;
      for (let y = Math.max(1, by * BLOCK); y < Math.min(height - 1, (by + 1) * BLOCK); y += 1) {
        for (let x = Math.max(1, bx * BLOCK); x < Math.min(width - 1, (bx + 1) * BLOCK); x += 1) {
          const i = y * width + x;
          e += Math.abs(4 * L[i] - L[i - 1] - L[i + 1] - L[i - width] - L[i + width]);
          count += 1;
        }
      }
      sharpness[by * blocksX + bx] = count ? e / count : 0;
    }
  }
  let peak = 0;
  for (const v of sharpness) peak = Math.max(peak, v);
  if (peak > 0) for (let i = 0; i < sharpness.length; i += 1) sharpness[i] /= peak;

  const hasSubject = subject && sw / n >= 0.01;
  return {
    width, height,
    meanL: n ? sum / n : 0,
    lowL: percentile(0.02),
    highL: percentile(0.98),
    clippedHighlights: n ? hi / n : 0,
    clippedShadows: n ? lo / n : 0,
    subjectL: hasSubject ? sL / sw : null,
    backgroundL: hasSubject && bw > 0 ? bL / bw : null,
    subjectCentre: hasSubject ? { x: sx / sw / width, y: sy / sw / height } : null,
    subjectShare: subject ? sw / n : 0,
    neutralCast: { a: castN ? castA / castN : 0, b: castN ? castB / castN : 0, share: n ? castN / n : 0 },
    clipMap, sharpness, blocksX, blocksY,
  };
}
