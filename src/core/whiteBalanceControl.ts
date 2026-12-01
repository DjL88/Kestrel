/**
 * Edit's white balance in InFlight V3 (V2's Kelvin and eyedropper, gap G4): the pure rules behind the Temperature in
 * kelvin, Tint, As shot and the eyedropper. No DOM; unit-tested in whiteBalanceControl.test.ts.
 *
 * - A RAW with an as-shot estimate (crates/kestrel-raw `as_shot_white_of`, read from the file's own white-balance
 *   coefficients and colour matrix) gets a Temperature in kelvin, stored as the recipe's `whiteBalance` against that
 *   estimate (src/core/asShotWhite.ts). The figure is an estimate, never the camera maker's own number, and is said so.
 * - A JPEG, HEIC or PNG, and a RAW without an estimate, keep the relative Warmth: there is no recorded light to name.
 * - The eyedropper reads the unedited working picture (linear light, before tone) round the spot and solves for the
 *   recipe's own controls through `neutralBalance` (src/core/neutralWhite.ts), so it is one ordinary, undoable change.
 * - The kelvin slider moves evenly in mireds (a million over kelvin), as the eye sees colour temperature: the warm end
 *   does not race past in a few pixels while the blue end crawls.
 */
import { KELVIN_MAX, KELVIN_MIN, validWhiteBalance, type AsShotWhite } from './asShotWhite';
import { neutralBalance, samplePatch, type Rgb } from './neutralWhite';
import type { PhotoEdit } from './photoEdits';

/** The kelvin slider's ends (most daylight, flash and tungsten scenes; Auto and the eyedropper may store beyond). */
export const KELVIN_SLIDER_MIN = 2000;
export const KELVIN_SLIDER_MAX = 12000;
/** Slider positions: 0 is the warmest light (most blue-correcting), SLIDER_STEPS the bluest. */
export const KELVIN_SLIDER_STEPS = 1000;

const MIRED_HIGH = 1e6 / KELVIN_SLIDER_MIN;
const MIRED_LOW = 1e6 / KELVIN_SLIDER_MAX;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Where white balance comes from for this photo: the RAW's as-shot estimate (kelvin) or relative only. */
export type WhiteBalanceSource = 'raw-estimate' | 'relative';

export function whiteBalanceSource(asShot: AsShotWhite | null | undefined): WhiteBalanceSource {
  return asShot && finite(asShot.kelvin) && asShot.kelvin >= KELVIN_MIN && asShot.kelvin <= KELVIN_MAX ? 'raw-estimate' : 'relative';
}

/** A kelvin value rounded the way it is shown and stored (whole tens). */
export const roundKelvin = (kelvin: number) => Math.round(clamp(kelvin, KELVIN_MIN, KELVIN_MAX) / 10) * 10;

/** The slider position (0..KELVIN_SLIDER_STEPS) of a temperature, even in mireds. Beyond the ends sits at the end. */
export function kelvinToPosition(kelvin: number): number {
  const mired = 1e6 / clamp(finite(kelvin) ? kelvin : 5500, KELVIN_SLIDER_MIN, KELVIN_SLIDER_MAX);
  return Math.round(((MIRED_HIGH - mired) / (MIRED_HIGH - MIRED_LOW)) * KELVIN_SLIDER_STEPS);
}

/** The temperature at a slider position, rounded to tens of kelvin. */
export function positionToKelvin(position: number): number {
  const t = clamp(finite(position) ? position : 0, 0, KELVIN_SLIDER_STEPS) / KELVIN_SLIDER_STEPS;
  return roundKelvin(1e6 / (MIRED_HIGH - t * (MIRED_HIGH - MIRED_LOW)));
}

/**
 * The temperature this recipe shows for a photo with this as-shot estimate: the recipe's own when it was set against
 * the same estimate, otherwise as shot. Null when the photo has no estimate (relative Warmth only).
 */
export function kelvinOf(recipe: PhotoEdit | null | undefined, asShot: AsShotWhite | null | undefined): number | null {
  if (whiteBalanceSource(asShot) !== 'raw-estimate') return null;
  const wb = recipe?.whiteBalance;
  if (validWhiteBalance(wb) && Math.abs(wb.asShotK - asShot!.kelvin) < 1) return wb.kelvin;
  return asShot!.kelvin;
}

/** The patch that sets the temperature (as shot when within a degree: the field is then removed). */
export function kelvinPatch(asShotK: number, kelvin: number): Partial<PhotoEdit> {
  const k = roundKelvin(kelvin);
  const base = Math.round(asShotK);
  return { whiteBalance: Math.abs(k - base) < 1 ? undefined : { asShotK: base, kelvin: k } };
}

/** As shot: the camera's own white balance, with no Warmth or Tint on top. One Undo step. */
export const AS_SHOT_PATCH: Readonly<Partial<PhotoEdit>> = Object.freeze({ whiteBalance: undefined, warmth: 0, tint: 0 });

/** True when the recipe is at the camera's white balance (no kelvin change, no Warmth, no Tint). */
export function isAsShot(recipe: PhotoEdit | null | undefined): boolean {
  if (!recipe) return true;
  const wb = recipe.whiteBalance;
  const kelvinMoved = validWhiteBalance(wb) && Math.abs(wb.kelvin - wb.asShotK) >= 1;
  return !kelvinMoved && Math.abs(recipe.warmth ?? 0) < 0.005 && Math.abs(recipe.tint ?? 0) < 0.005;
}

/** What the eyedropper found. `patch` is null when the spot could not be read (clipped, too dark or off the picture). */
export interface PickedWhite {
  patch: Partial<PhotoEdit> | null;
  /** A control reached its end before the spot was fully neutral (said in words; the change is still made). */
  limited: boolean;
  /** Why nothing changed. */
  refused: 'unreadable' | null;
}

/**
 * The eyedropper: the setting that makes the spot at (fx, fy) of the unedited working picture (sRGB-encoded RGBA, as
 * drawn) neutral grey. Warmth and Tint are kept inside the Adjust sliders (`limits`), so the sliders show the result.
 */
export function pickNeutral(
  pixels: Uint8ClampedArray, width: number, height: number, fx: number, fy: number,
  asShot: AsShotWhite | null | undefined, limits: { warmth: readonly [number, number]; tint: readonly [number, number] },
): PickedWhite {
  if (!(fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1)) return { patch: null, limited: false, refused: 'unreadable' };
  // A small patch, not one pixel: about 0.4 % of the long edge, at least 2 px (V2's size).
  const radius = Math.max(2, Math.round(Math.max(width, height) * 0.004));
  const sample: Rgb | null = samplePatch(pixels, width, height, fx * (width - 1), fy * (height - 1), radius);
  if (!sample) return { patch: null, limited: false, refused: 'unreadable' };
  return balancePatch(sample, asShot, limits);
}

/** The patch for a linear sample (the eyedropper's, or any other neutral reference). */
export function balancePatch(
  sample: Rgb, asShot: AsShotWhite | null | undefined, limits: { warmth: readonly [number, number]; tint: readonly [number, number] },
): PickedWhite {
  const raw = whiteBalanceSource(asShot) === 'raw-estimate';
  const found = neutralBalance(sample, raw ? asShot!.kelvin : undefined);
  const round2 = (v: number) => { const r = Math.round(v * 100) / 100; return Object.is(r, -0) ? 0 : r; };
  const warmth = round2(clamp(found.warmth, limits.warmth[0], limits.warmth[1]));
  const tint = round2(clamp(found.tint, limits.tint[0], limits.tint[1]));
  const limited = found.limited || Math.abs(warmth - found.warmth) > 0.006 || Math.abs(tint - found.tint) > 0.006;
  const whiteBalance = raw && found.whiteBalance ? kelvinPatch(found.whiteBalance.asShotK, found.whiteBalance.kelvin).whiteBalance : undefined;
  return { patch: { warmth, tint, whiteBalance }, limited, refused: null };
}
