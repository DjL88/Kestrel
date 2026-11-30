/**
 * Motion behind: a linear motion blur of the background only, as if the camera panned with the subject.
 *
 * The subject is first lifted out: its area (grown a little, so its fringe goes too) is filled from the surrounding
 * background by push-pull diffusion. Only that background plate is blurred, so no subject colour smears outward as a
 * bright or dark halo or a ghost. The sharp subject is then composited back over the blur with its feathered mask;
 * where the mask is solid, subject pixels are returned untouched.
 */
import {
  type EffectImage, type EffectMask, type FrameWindow, backgroundPlate as backgroundPlateImport, featherMask as featherMaskImport, lineBlur as lineBlurImport, pctToPx as pctToPxImport, wholeFrame as wholeFrameImport,
} from './common';

// Local copies of imported helpers: some module loaders turn every imported name into a getter call, which is
// slow inside per-pixel loops.
const backgroundPlate = backgroundPlateImport, featherMask = featherMaskImport, lineBlur = lineBlurImport, pctToPx = pctToPxImport, wholeFrame = wholeFrameImport;

export interface MotionBehindParams {
  /** Direction of the motion, degrees (0 is left–right, 90 is up–down in image coordinates). */
  angle: number;
  /** Blur length, % of the long edge. */
  length: number;
  /** 0..100: feather of the subject's edge. */
  softEdge: number;
}

export const MOTION_BEHIND_DEFAULTS: MotionBehindParams = { angle: 0, length: 4, softEdge: 20 };

const featherPx = (softEdge: number, frame: FrameWindow) => pctToPx(0.03 + 0.25 * (softEdge / 100), frame);

export function motionBehind(image: EffectImage, mask: EffectMask, params: MotionBehindParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h } = image;
  const feather = featherPx(params.softEdge, frame);
  const alpha = featherMask(mask.data, w, h, feather);
  // Grow the hole past the feather so the plate never contains the subject's edge colours.
  const plate = backgroundPlate(image, { ...mask, data: alpha }, Math.ceil(2 + feather));
  const rad = (params.angle * Math.PI) / 180;
  const length = pctToPx(params.length, frame);
  const out = new Uint16Array(image.data.length);
  const d = image.data;
  for (let c = 0; c < 3; c += 1) {
    const blurred = lineBlur(plate[c], w, h, Math.cos(rad), Math.sin(rad), length);
    for (let i = 0, j = c; i < blurred.length; i += 1, j += 3) {
      const a = alpha[i];
      out[j] = a >= 1 ? d[j] : Math.round(Math.min(65535, Math.max(0, d[j] * a + blurred[i] * (1 - a))));
    }
  }
  return { width: w, height: h, data: out };
}
