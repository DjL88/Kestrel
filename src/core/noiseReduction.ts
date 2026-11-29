import { denoiseChromaRGBA } from './naturalChromaDenoise';
import { denoiseLuminance } from './luminanceDenoise';
import type { PhotoEdit } from './photoEdits';
import { hasDenoiseZones } from './denoiseZones';
import { denoiseBudget } from './ownDenoise';
import { ownDenoise } from './ownDenoiseImage';

/** Stops of light per exposure unit (the same 0.4 the editor and Auto use). */
const EXPOSURE_EV_PER_UNIT = 0.4;

/**
 * Strength 0 to 1 for the camera-aware denoise: the 0 to 2 slider halved, then raised for an exposure lift (the noise
 * shows more once brightened), never above 1. It is kept to steps of 1/40 (any non-zero strength is at least one step),
 * so a small exposure or strength change does not make a new denoise: the V3 editor keeps the denoised picture and
 * re-renders only the tone while the strength is unchanged. Preview and export read this same value.
 */
export const OWN_STRENGTH_STEPS = 40;
export const ownDenoiseStrength = (edit: PhotoEdit) => {
  const s = Math.min(1, noiseStrength(edit.denoiseOwn) * denoiseBudget(undefined, Math.max(0, edit.exposure ?? 0) * EXPOSURE_EV_PER_UNIT));
  return s > 0 ? Math.max(1, Math.round(s * OWN_STRENGTH_STEPS)) / OWN_STRENGTH_STEPS : 0;
};

/** How strongly the colour filter blends in for a slider position of 0 to 2. */
export const noiseStrength = (denoise: number | undefined) => Math.min(1, Math.max(0, (denoise ?? 0) / 2));

export const hasNoiseReduction = (edit: PhotoEdit) => noiseStrength(edit.denoiseOwn) > 0 || noiseStrength(edit.denoise) > 0 || noiseStrength(edit.denoiseLuminance) > 0 || hasDenoiseZones(edit.denoiseZones);

/** Largest frame the colour filter will run on. Beyond it the photo is left as it is, never half-processed. */
const MAX_PIXELS = 80_000_000;

/**
 * Colour noise reduction on the original (unedited) pixels, so tone and sharpening never amplify the speckle.
 * Edges and fine luminance texture are untouched: only colour is smoothed. Returns the input when nothing is to be done.
 * Past the first half of the slider the wider 5 x 5 neighbourhood is used.
 */
export function applyNoiseReduction(pixels: Uint8ClampedArray, width: number, height: number, edit: PhotoEdit): Uint8ClampedArray {
  const strength = noiseStrength(edit.denoise);
  const luma = noiseStrength(edit.denoiseLuminance);
  const zoned = hasDenoiseZones(edit.denoiseZones);
  const own = ownDenoiseStrength(edit);
  if ((!strength && !luma && !zoned && !own) || width * height > MAX_PIXELS) return pixels;
  // The camera-aware denoise goes first, on the original pixels, with its own quality guard; the controls below then act on its result.
  if (own > 0) pixels = ownDenoise(pixels, width, height, { strength: own, guard: true }).pixels;
  const result = strength ? denoiseChromaRGBA(pixels, width, height, { strength, radius: (edit.denoise ?? 0) > 1 ? 2 : 1 }) : new Uint8ClampedArray(pixels);
  if (luma || zoned) denoiseLuminance(result, width, height, luma, undefined, edit.denoiseZones);
  return result;
}
