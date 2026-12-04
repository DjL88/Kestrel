/**
 * Upright-style levelling from straight lines (classical, no learned model). The preview's luminance is run through
 * Sobel edges and a Hough transform restricted to near-horizontal and near-vertical lines. Strong lines propose a
 * rotation that the existing Frame straighten applies (crop-to-fit is the framing's own rotation coverage), so the
 * result is the ordinary reversible framing recipe. Converging verticals (keystone) are measured and reported, but the
 * framing recipe has no perspective transform yet, so they are never "corrected" here. No strong lines: no proposal.
 */

export type UprightMode = 'level' | 'vertical';

export interface UprightLine {
  /** Line direction in degrees, screen coordinates (y down). Near 0 = horizontal, near 90 = vertical. */
  angle: number;
  /** Signed distance from the image centre along the line's normal, in pixels of the analysed image. */
  rho: number;
  votes: number;
}

export interface UprightAnalysis {
  horizontals: UprightLine[];
  verticals: UprightLine[];
  width: number;
  height: number;
}

export type UprightProposal =
  | { kind: 'rotate'; straighten: number; lines: number; keystoneDegrees: number | null }
  | { kind: 'unknown'; reason: 'no-lines' | 'disagree' };

const SEARCH = 20; // degrees either side of horizontal / vertical
const STEP = 0.25;

/** Luminance (0..1) from RGBA bytes. */
export function lumaFromRgba(data: ArrayLike<number>, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  return out;
}

/** Find strong near-horizontal and near-vertical straight lines with Sobel edges and a bounded Hough transform. */
export function analyseUprightLines(luma: Float32Array, width: number, height: number): UprightAnalysis {
  const empty: UprightAnalysis = { horizontals: [], verticals: [], width, height };
  if (width < 16 || height < 16 || luma.length < width * height) return empty;
  const cx = width / 2, cy = height / 2;
  const diag = Math.ceil(Math.hypot(width, height));
  const rows = 2 * diag + 1;
  const bins = Math.round((2 * SEARCH) / STEP) + 1;
  // family 0: horizontal lines (direction near 0°); family 1: vertical lines (near 90°).
  const acc = [new Float32Array(bins * rows), new Float32Array(bins * rows)];
  const nx = [new Float32Array(bins), new Float32Array(bins)], ny = [new Float32Array(bins), new Float32Array(bins)];
  for (let f = 0; f < 2; f++) for (let b = 0; b < bins; b++) {
    const dir = (f * 90 - SEARCH + b * STEP) * Math.PI / 180;
    nx[f][b] = -Math.sin(dir); ny[f][b] = Math.cos(dir);
  }
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const gx = (luma[i - width + 1] + 2 * luma[i + 1] + luma[i + width + 1]) - (luma[i - width - 1] + 2 * luma[i - 1] + luma[i + width - 1]);
    const gy = (luma[i + width - 1] + 2 * luma[i + width] + luma[i + width + 1]) - (luma[i - width - 1] + 2 * luma[i - width] + luma[i - width + 1]);
    if (Math.hypot(gx, gy) < 0.25) continue;
    // Edge direction is perpendicular to the gradient; fold to [-90, 90).
    let dir = Math.atan2(gy, gx) * 180 / Math.PI + 90;
    while (dir >= 90) dir -= 180;
    while (dir < -90) dir += 180;
    // Local edge directions on stepped (aliased) edges wander far from the line's true angle, so each edge pixel votes
    // across its whole family; the Hough peak, not the local direction, decides the angle.
    const fam = Math.abs(dir) < 45 ? 0 : 1;
    const px = x - cx, py = y - cy;
    const a = acc[fam];
    for (let b = 0; b < bins; b++) a[b * rows + Math.round(px * nx[fam][b] + py * ny[fam][b]) + diag] += 1;
  }
  const pick = (fam: number): UprightLine[] => {
    const a = acc[fam];
    const minVotes = 0.3 * (fam === 0 ? width : height);
    const used = new Uint8Array(a.length);
    const found: UprightLine[] = [];
    for (let k = 0; k < 12; k++) {
      let best = -1, bestV = minVotes;
      for (let j = 0; j < a.length; j++) if (!used[j] && a[j] > bestV) { bestV = a[j]; best = j; }
      if (best < 0) break;
      const b = Math.floor(best / rows), r = (best % rows) - diag;
      // Suppress the neighbourhood so one edge counts as one line.
      for (let db = -12; db <= 12; db++) for (let dr = -4; dr <= 4; dr++) {
        const bb = b + db, rr = r + dr + diag;
        if (bb >= 0 && bb < bins && rr >= 0 && rr < rows) used[bb * rows + rr] = 1;
      }
      found.push({ angle: fam * 90 - SEARCH + b * STEP, rho: r, votes: bestV });
    }
    return found;
  };
  return { horizontals: pick(0), verticals: pick(1), width, height };
}

const weightedMedian = (items: { value: number; weight: number }[]) => {
  const sorted = [...items].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((s, i) => s + i.weight, 0);
  let run = 0;
  for (const item of sorted) { run += item.weight; if (run >= total / 2) return item.value; }
  return sorted[sorted.length - 1].value;
};

/**
 * Propose a straighten angle in the framing's degrees (positive turns the picture clockwise on screen).
 * Level uses horizontal lines (falling back to verticals); Vertical uses vertical lines (falling back to horizontals).
 * Unknown when there are no strong lines, or when they disagree (under 60% of the line weight within 3° of the median).
 */
export function proposeUpright(analysis: UprightAnalysis, mode: UprightMode): UprightProposal {
  const tiltsH = analysis.horizontals.map((l) => ({ value: l.angle, weight: l.votes }));
  const tiltsV = analysis.verticals.map((l) => ({ value: l.angle - 90, weight: l.votes }));
  const primary = mode === 'level' ? tiltsH : tiltsV;
  const used = primary.length ? primary : mode === 'level' ? tiltsV : tiltsH;
  if (!used.length) return { kind: 'unknown', reason: 'no-lines' };
  const tilt = weightedMedian(used);
  const agreeing = used.filter((t) => Math.abs(t.value - tilt) <= 3);
  const share = agreeing.reduce((s, t) => s + t.weight, 0) / used.reduce((s, t) => s + t.weight, 0);
  if (share < 0.6) return { kind: 'unknown', reason: 'disagree' };
  const straighten = Math.round(-weightedMedian(agreeing) * 10) / 10 || 0;
  return { kind: 'rotate', straighten, lines: agreeing.length, keystoneDegrees: keystone(analysis) };
}

/** Convergence of vertical lines across the frame (degrees between the outermost two); null with fewer than 2. */
export function keystone(analysis: UprightAnalysis): number | null {
  const v = analysis.verticals;
  if (v.length < 2) return null;
  const sorted = [...v].sort((a, b) => a.rho - b.rho);
  const spread = Math.abs(sorted[0].angle - sorted[sorted.length - 1].angle);
  return spread < 0.5 ? 0 : Math.round(spread * 10) / 10;
}
