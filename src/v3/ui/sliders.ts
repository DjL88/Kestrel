/**
 * The short Fine-tune section on Edit best: which recipe field each slider moves and its range. Ranges are the
 * editor's own limits (`KNOB_LIMITS` in src/core/enhanceRecipe.ts for exposure and warmth, the -2..2 tone range in
 * photoEdits.ts, and 0..2 for InFlight's own denoise), so a slider can never write a value the renderer refuses.
 * They are copied, not imported: enhanceRecipe.ts reaches core/types.ts, which names a model file, and V3 must not
 * reach one (src/v3/noModels.test.ts). logic.test.ts reads enhanceRecipe.ts as text and fails if they drift apart.
 */
import type { PhotoEdit } from '../../core/photoEdits';

export type SliderField = 'exposure' | 'shadows' | 'highlights' | 'warmth' | 'vibrance' | 'denoiseOwn';

export interface SliderSpec {
  field: SliderField;
  /** Key of the label in the `v3` words. */
  label: 'sliderExposure' | 'sliderShadows' | 'sliderHighlights' | 'sliderWarmth' | 'sliderVibrance' | 'sliderNoise';
  min: number;
  max: number;
  step: number;
}

/** `KNOB_LIMITS.exposure` and `KNOB_LIMITS.warmth` in enhanceRecipe.ts. */
export const EXPOSURE_LIMITS: readonly [number, number] = [-2.5, 2.5];
export const WARMTH_LIMITS: readonly [number, number] = [-1, 1];
/** Tone controls in photoEdits.ts run from -2 to 2. */
const TONE: readonly [number, number] = [-2, 2];

export const SLIDERS: readonly SliderSpec[] = [
  { field: 'exposure', label: 'sliderExposure', min: EXPOSURE_LIMITS[0], max: EXPOSURE_LIMITS[1], step: 0.05 },
  { field: 'shadows', label: 'sliderShadows', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'highlights', label: 'sliderHighlights', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'warmth', label: 'sliderWarmth', min: WARMTH_LIMITS[0], max: WARMTH_LIMITS[1], step: 0.05 },
  { field: 'vibrance', label: 'sliderVibrance', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'denoiseOwn', label: 'sliderNoise', min: 0, max: 2, step: 0.05 },
];

/** The slider's value for a recipe: an absent field is 0. */
export function sliderValue(recipe: PhotoEdit | null | undefined, field: SliderField): number {
  const value = recipe ? (recipe[field] as number | undefined) : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** A clamped, step-rounded patch for one slider. */
export function sliderPatch(spec: SliderSpec, value: number): Partial<PhotoEdit> {
  const clamped = Math.min(spec.max, Math.max(spec.min, Number.isFinite(value) ? value : 0));
  const rounded = Math.round(clamped / spec.step) * spec.step;
  return { [spec.field]: Math.round(rounded * 100) / 100 } as Partial<PhotoEdit>;
}
