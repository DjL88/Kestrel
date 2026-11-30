/**
 * Zoom burst: a radial blur streaking out from the subject's centre, as if the lens were zoomed during the exposure.
 * The subject stays sharp under its mask; the background behind it is filled first (as in Motion behind), so the
 * streaks carry background colour only and the subject leaves no ghost.
 */
import {
  type EffectImage, type EffectMask, type FrameWindow, backgroundPlate as backgroundPlateImport, clamp as clampImport, featherMask as featherMaskImport, pctToPx as pctToPxImport, sampleBilinear as sampleBilinearImport, wholeFrame as wholeFrameImport,
} from './common';

// Local copies of imported helpers: some module loaders turn every imported name into a getter call, which is
// slow inside per-pixel loops.
const backgroundPlate = backgroundPlateImport, clamp = clampImport, featherMask = featherMaskImport, pctToPx = pctToPxImport, sampleBilinear = sampleBilinearImport, wholeFrame = wholeFrameImport;

export interface ZoomBurstParams {
  /** 0..100: how strong the zoom streaks are. */
  amount: number;
  /** 0..100: feather of the subject's edge. */
  softEdge: number;
  /** Centre, 0..1 of the frame. Filled from the subject's centre when not given. */
  centre?: { x: number; y: number };
}

export const ZOOM_BURST_DEFAULTS: ZoomBurstParams = { amount: 45, softEdge: 20 };

/** The smallest scale a streak reaches toward the centre: 1 is no blur. */
export const zoomMinScale = (amount: number) => 1 - 0.3 * clamp(amount / 100, 0, 1);

/**
 * Radial blur: each pixel averages samples along its ray to the centre (cx, cy in pixels), from scale 1 down to
 * minScale. Built from pair-averaging passes, like the line blur, so cost grows with log2 of the streak length.
 */
export function radialBlur(src: Float32Array, w: number, h: number, cx: number, cy: number, minScale: number): Float32Array {
  const far = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
  const streak = far * (1 - minScale);
  const k = streak < 1 ? 0 : Math.min(9, Math.ceil(Math.log2(Math.max(2, streak))));
  let a = new Float32Array(src);
  if (k === 0) return a;
  let b = new Float32Array(src.length);
  const base = Math.pow(minScale, 1 / ((1 << k) - 1));
  for (let i = 0; i < k; i += 1) {
    const s = Math.pow(base, 1 << i);
    for (let y = 0; y < h; y += 1) {
      const sy = cy + (y + 0.5 - cy) * s - 0.5;
      for (let x = 0; x < w; x += 1) {
        const p = y * w + x;
        b[p] = 0.5 * (a[p] + sampleBilinear(a, w, h, cx + (x + 0.5 - cx) * s - 0.5, sy));
      }
    }
    const t = a; a = b; b = t;
  }
  return a;
}

export function zoomBurst(image: EffectImage, mask: EffectMask, params: ZoomBurstParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h } = image;
  const centre = params.centre ?? { x: 0.5, y: 0.5 };
  const cx = centre.x * frame.fullWidth - frame.x, cy = centre.y * frame.fullHeight - frame.y;
  const feather = pctToPx(0.03 + 0.25 * (params.softEdge / 100), frame);
  const alpha = featherMask(mask.data, w, h, feather);
  const plate = backgroundPlate(image, { ...mask, data: alpha }, Math.ceil(2 + feather));
  const minScale = zoomMinScale(params.amount);
  const out = new Uint16Array(image.data.length);
  const d = image.data;
  for (let c = 0; c < 3; c += 1) {
    const blurred = radialBlur(plate[c], w, h, cx, cy, minScale);
    for (let i = 0, j = c; i < blurred.length; i += 1, j += 3) {
      const a = alpha[i];
      out[j] = a >= 1 ? d[j] : Math.round(Math.min(65535, Math.max(0, d[j] * a + blurred[i] * (1 - a))));
    }
  }
  return { width: w, height: h, data: out };
}
