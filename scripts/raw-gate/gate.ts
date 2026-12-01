/**
 * The RAW quality gate's verdict: today's numbers against the committed baseline (no regressions) and against the
 * target (Kestrel's develop matches or beats the camera's own JPEG). Pure.
 */

/** The numbers the gate keeps for one file (all Kestrel against the camera's embedded JPEG). */
export interface FileMetrics {
  file: string;
  sha256: string;
  /** Fine detail on the sharpest 100% crops, Kestrel divided by camera (Laplacian RMS). 1.0 = as crisp. */
  detailRatio: number;
  /** The same with the gradient magnitude, which weighs edges more than texture. */
  gradientRatio: number;
  /** Noise in flat areas, Kestrel divided by camera. */
  noiseRatio: number;
  /** Mean OKLab distance x 100 over the frame. */
  dE: number;
  /** Mean lightness difference, OKLab L x 100 (negative = Kestrel darker). */
  dL: number;
  da: number;
  db: number;
  /** Mean chroma, Kestrel divided by camera. */
  chromaRatio: number;
  /** Largest gap between the tone curves, OKLab L x 100. */
  toneMaxDiff: number;
  /** Spread of lightness, Kestrel divided by camera. */
  contrastRatio: number;
  /**
   * Posterisation (metrics.ts `flatInTexture`): the share of textured pixels on the detail crops that are flat, Kestrel's
   * own. Sharpening cut hard at the neighbourhood's range made it 0.0057 to 0.0088 on the CC0 Z 8 and Z5 II samples (the
   * "painted" look) against 0.0029 to 0.0047 with no sharpening. Absent in baselines from before it was measured.
   */
  flatInTexture?: number;
  /** The camera JPEG's flat-in-texture share on the same crops, for reference. */
  cameraFlatInTexture?: number;
}

export interface Baseline {
  note: string;
  engine: string;
  files: FileMetrics[];
}

/** How far a number may move the wrong way before the gate fails (run-to-run and platform float drift is far smaller). */
export const TOLERANCE = {
  detailRatio: 0.03,
  gradientRatio: 0.03,
  noiseRatio: 0.08,
  dE: 0.75,
  dL: 0.75,
  toneMaxDiff: 1.5,
  chromaRatio: 0.05,
  contrastRatio: 0.05,
  /** Flat-in-texture may rise to this many times the baseline (plus FLAT_FLOOR) before the gate fails. */
  flatInTexture: 1.4,
} as const;
/** Added to the flat-in-texture ceiling, so a baseline near zero does not fail on a few pixels. */
export const FLAT_FLOOR = 0.0005;

/** Where the develop has to get to: at least as crisp as the camera, the same colour and tone, no noisier. */
export const TARGET = { detailRatio: 1.0, gradientRatio: 1.0, noiseRatio: 1.0, dE: 2.0, dL: 1.0, toneMaxDiff: 2.0 } as const;

export interface Verdict {
  regressions: string[];
  improvements: string[];
  targetsMissed: string[];
}

const f3 = (v: number) => v.toFixed(3);
const f2 = (v: number) => v.toFixed(2);

/**
 * Regressions fail the gate. Detail, colour and tone must not move the wrong way by more than the tolerance. Noise may
 * rise (sharpening adds some) but never above the camera's own level plus the tolerance, or the baseline if that was
 * already higher.
 */
export function judge(current: FileMetrics[], baseline: Baseline): Verdict {
  const regressions: string[] = [], improvements: string[] = [], targetsMissed: string[] = [];
  const byFile = new Map(current.map(m => [m.file, m]));
  for (const base of baseline.files) {
    const now = byFile.get(base.file);
    if (!now) { regressions.push(`${base.file}: not measured (the develop or the embedded JPEG failed)`); continue; }
    if (base.sha256 && now.sha256 !== base.sha256) { regressions.push(`${base.file}: sample file changed (sha256 ${now.sha256.slice(0, 12)}, baseline ${base.sha256.slice(0, 12)})`); continue; }
    const worse = (what: string, cur: number, was: number, fmt: (v: number) => string) => regressions.push(`${base.file}: ${what} ${fmt(cur)} (baseline ${fmt(was)})`);
    const better = (what: string, cur: number, was: number, fmt: (v: number) => string) => improvements.push(`${base.file}: ${what} ${fmt(cur)} (baseline ${fmt(was)})`);
    if (now.detailRatio < base.detailRatio - TOLERANCE.detailRatio) worse('detail ratio fell to', now.detailRatio, base.detailRatio, f3);
    else if (now.detailRatio > base.detailRatio + TOLERANCE.detailRatio) better('detail ratio rose to', now.detailRatio, base.detailRatio, f3);
    if (now.gradientRatio < base.gradientRatio - TOLERANCE.gradientRatio) worse('edge ratio fell to', now.gradientRatio, base.gradientRatio, f3);
    const noiseCeiling = Math.max(base.noiseRatio, TARGET.noiseRatio) + TOLERANCE.noiseRatio;
    if (now.noiseRatio > noiseCeiling) worse('noise ratio rose to', now.noiseRatio, base.noiseRatio, f3);
    if (now.dE > base.dE + TOLERANCE.dE) worse('colour difference (OKLab dE x100) rose to', now.dE, base.dE, f2);
    else if (now.dE < base.dE - TOLERANCE.dE) better('colour difference (OKLab dE x100) fell to', now.dE, base.dE, f2);
    if (Math.abs(now.dL) > Math.abs(base.dL) + TOLERANCE.dL) worse('lightness offset (dL x100) grew to', now.dL, base.dL, f2);
    if (now.toneMaxDiff > base.toneMaxDiff + TOLERANCE.toneMaxDiff) worse('tone curve gap (L x100) grew to', now.toneMaxDiff, base.toneMaxDiff, f2);
    if (Math.abs(now.chromaRatio - 1) > Math.abs(base.chromaRatio - 1) + TOLERANCE.chromaRatio) worse('chroma ratio moved to', now.chromaRatio, base.chromaRatio, f3);
    if (Math.abs(now.contrastRatio - 1) > Math.abs(base.contrastRatio - 1) + TOLERANCE.contrastRatio) worse('contrast ratio moved to', now.contrastRatio, base.contrastRatio, f3);
    // Posterisation: the "painted" look the detail ratio scores as more detail, not less.
    if (base.flatInTexture !== undefined && now.flatInTexture !== undefined && now.flatInTexture > base.flatInTexture * TOLERANCE.flatInTexture + FLAT_FLOOR) {
      worse('flat-in-texture share (posterised texture) rose to', now.flatInTexture, base.flatInTexture, (v) => v.toFixed(4));
    }
  }
  for (const now of current) targetsMissed.push(...missedTargets(now));
  return { regressions, improvements, targetsMissed };
}

/** The targets one file misses, in plain words. */
export function missedTargets(m: FileMetrics): string[] {
  const out: string[] = [];
  if (m.detailRatio < TARGET.detailRatio) out.push(`${m.file}: detail ratio ${f3(m.detailRatio)} (target at least ${TARGET.detailRatio.toFixed(1)}): softer than the camera's JPEG`);
  if (m.gradientRatio < TARGET.gradientRatio) out.push(`${m.file}: edge ratio ${f3(m.gradientRatio)} (target at least ${TARGET.gradientRatio.toFixed(1)})`);
  if (m.noiseRatio > TARGET.noiseRatio) out.push(`${m.file}: noise ratio ${f3(m.noiseRatio)} (target at most ${TARGET.noiseRatio.toFixed(1)})`);
  if (m.dE > TARGET.dE) out.push(`${m.file}: colour difference ${f2(m.dE)} (target at most ${TARGET.dE.toFixed(1)})`);
  if (Math.abs(m.dL) > TARGET.dL) out.push(`${m.file}: lightness offset ${f2(m.dL)} (target within ±${TARGET.dL.toFixed(1)})`);
  if (m.toneMaxDiff > TARGET.toneMaxDiff) out.push(`${m.file}: tone curve gap ${f2(m.toneMaxDiff)} (target at most ${TARGET.toneMaxDiff.toFixed(1)})`);
  return out;
}
