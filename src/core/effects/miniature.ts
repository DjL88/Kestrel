/**
 * Miniature (tilt-shift): a sharp band across the frame, with blur growing smoothly outside it, plus a little extra
 * saturation and contrast, so a real scene reads like a model. Strip-safe: blur reach is bounded, and the band is
 * placed in whole-frame coordinates.
 */
import {
  type EffectImage, type FrameWindow, LUMA_WEIGHTS as LUMA_WEIGHTSImport, MAX16 as MAX16Import, channelPlane as channelPlaneImport, clamp as clampImport, clamp16 as clamp16Import, pctToPx as pctToPxImport, smoothstep as smoothstepImport, softBlur as softBlurImport, softBlurReach as softBlurReachImport, wholeFrame as wholeFrameImport,
} from './common';
import {
  contrastCurve as contrastCurveImport,
} from './classicLooks';

// Local copies of imported helpers: some module loaders turn every imported name into a getter call, which is
// slow inside per-pixel loops.
const LUMA_WEIGHTS = LUMA_WEIGHTSImport, MAX16 = MAX16Import, channelPlane = channelPlaneImport, clamp = clampImport, clamp16 = clamp16Import, pctToPx = pctToPxImport, smoothstep = smoothstepImport, softBlur = softBlurImport, softBlurReach = softBlurReachImport, wholeFrame = wholeFrameImport, contrastCurve = contrastCurveImport;

export interface MiniatureParams {
  /** Centre of the sharp band, 0..1 of the frame. */
  centre: { x: number; y: number };
  /** Tilt of the band, degrees (0 is horizontal). */
  angle: number;
  /** 0..100: height of the sharp band as a share of the frame's short edge. */
  bandSize: number;
  /** 0..100: strength of the blur at the far edges. */
  blur: number;
}

export const MINIATURE_DEFAULTS: MiniatureParams = { centre: { x: 0.5, y: 0.55 }, angle: 0, bandSize: 18, blur: 60 };

/** Blur levels blended between: 0 (sharp) to LEVELS (strongest). */
const LEVELS = 4;
const maxSigma = (params: MiniatureParams, frame: FrameWindow) => pctToPx(0.15 + 1.35 * (params.blur / 100), frame);
const levelSigmas = (params: MiniatureParams, frame: FrameWindow) => {
  const top = maxSigma(params, frame);
  return Array.from({ length: LEVELS }, (_, j) => (top * (j + 1)) / LEVELS);
};

/** How far the incremental blur cascade reaches, in pixels. */
export function miniatureReach(params: MiniatureParams, frame: FrameWindow): number {
  let prev = 0, reach = 0;
  for (const s of levelSigmas(params, frame)) { reach += softBlurReach(Math.sqrt(s * s - prev * prev)); prev = s; }
  return reach;
}

/** Blur amount 0 (in the band) to 1 (far from it) at a frame position. */
export function miniatureWeight(px: number, py: number, params: MiniatureParams, frame: FrameWindow): number {
  const rad = (params.angle * Math.PI) / 180;
  const nx = -Math.sin(rad), ny = Math.cos(rad); // band normal
  const short = Math.min(frame.fullWidth, frame.fullHeight);
  const dist = Math.abs((px + 0.5 - params.centre.x * frame.fullWidth) * nx + (py + 0.5 - params.centre.y * frame.fullHeight) * ny) / short;
  const half = 0.5 * (params.bandSize / 100);
  return smoothstep(half, half + 0.35, dist);
}

export function miniature(image: EffectImage, params: MiniatureParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h } = image;
  const n = w * h;
  const t = new Float32Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) t[y * w + x] = miniatureWeight(frame.x + x, frame.y + y, params, frame) * LEVELS;
  const sigmas = levelSigmas(params, frame);
  const planes: Float32Array[] = [];
  for (let c = 0; c < 3; c += 1) {
    const src = channelPlane(image, c);
    const acc = new Float32Array(n);
    // Level 0 (sharp) tent weight.
    for (let i = 0; i < n; i += 1) acc[i] = src[i] * Math.max(0, 1 - t[i]);
    let level = src, prev = 0;
    for (let j = 0; j < LEVELS; j += 1) {
      level = softBlur(level, w, h, Math.sqrt(sigmas[j] * sigmas[j] - prev * prev));
      prev = sigmas[j];
      const centre = j + 1;
      for (let i = 0; i < n; i += 1) {
        const wt = Math.max(0, 1 - Math.abs(t[i] - centre));
        if (wt > 0) acc[i] += level[i] * wt;
      }
    }
    planes.push(acc);
  }
  // A touch more colour and contrast: miniatures are usually bright, saturated scenes.
  const out = new Uint16Array(image.data.length);
  for (let i = 0; i < n; i += 1) {
    const r = planes[0][i] / MAX16, g = planes[1][i] / MAX16, b = planes[2][i] / MAX16;
    const l = LUMA_WEIGHTS[0] * r + LUMA_WEIGHTS[1] * g + LUMA_WEIGHTS[2] * b;
    const lc = contrastCurve(clamp(l, 0, 1), 0.25);
    const shift = lc - l;
    out[i * 3] = clamp16((l + (r - l) * 1.25 + shift) * MAX16);
    out[i * 3 + 1] = clamp16((l + (g - l) * 1.25 + shift) * MAX16);
    out[i * 3 + 2] = clamp16((l + (b - l) * 1.25 + shift) * MAX16);
  }
  return { width: w, height: h, data: out };
}
