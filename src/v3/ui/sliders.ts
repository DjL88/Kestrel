/**
 * The short Fine-tune section on Edit best: which recipe field each slider moves and its range. Ranges cover every value
 * Auto writes (src/core/autoDevelop.ts lifts a dark subject by up to 5 exposure units, as Natural Auto and the presets
 * allow) and stay inside what the renderer accepts: exposure -5..5, warmth as `KNOB_LIMITS` in src/core/enhanceRecipe.ts,
 * the -2..2 tone range in photoEdits.ts, and 0..2 for InFlight's own denoise.
 * They are copied, not imported: enhanceRecipe.ts reaches core/types.ts, which names a model file, and V3 must not
 * reach one (src/v3/noModels.test.ts). logic.test.ts reads enhanceRecipe.ts as text and fails if they drift apart.
 */
import type { PhotoEdit } from '../../core/photoEdits';

export type SliderField = 'exposure' | 'contrast' | 'shadows' | 'highlights' | 'whites' | 'blacks' | 'warmth' | 'tint' | 'vibrance' | 'denoiseOwn'
  | 'colour' | 'texture' | 'clarity' | 'sharpen';

export interface SliderSpec {
  field: SliderField;
  /** Key of the label in the `v3` words. */
  label: 'sliderExposure' | 'sliderContrast' | 'sliderShadows' | 'sliderHighlights' | 'sliderWhites' | 'sliderBlacks' | 'sliderWarmth' | 'sliderTint' | 'sliderVibrance' | 'sliderNoise'
    | 'adjSaturation' | 'adjTexture' | 'adjClarity' | 'adjSharpen';
  min: number;
  max: number;
  step: number;
}

/** Exposure units (0.4 EV each): Auto's guided dark lift reaches 5 (`DARK_LIFT_MAX_UNITS`), so the slider must too. */
export const EXPOSURE_LIMITS: readonly [number, number] = [-5, 5];
/** `KNOB_LIMITS.warmth` in enhanceRecipe.ts. */
export const WARMTH_LIMITS: readonly [number, number] = [-1, 1];
/** Tint in photoEdits.ts runs from -2 to 2; Auto writes at most ±0.5 (autoFinish.ts), so ±1 is plenty by hand. */
export const TINT_LIMITS: readonly [number, number] = [-1, 1];
/** Tone controls in photoEdits.ts run from -2 to 2. */
const TONE: readonly [number, number] = [-2, 2];

export const SLIDERS: readonly SliderSpec[] = [
  { field: 'exposure', label: 'sliderExposure', min: EXPOSURE_LIMITS[0], max: EXPOSURE_LIMITS[1], step: 0.05 },
  { field: 'contrast', label: 'sliderContrast', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'shadows', label: 'sliderShadows', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'highlights', label: 'sliderHighlights', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'whites', label: 'sliderWhites', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'blacks', label: 'sliderBlacks', min: TONE[0], max: TONE[1], step: 0.05 },
  { field: 'warmth', label: 'sliderWarmth', min: WARMTH_LIMITS[0], max: WARMTH_LIMITS[1], step: 0.05 },
  { field: 'tint', label: 'sliderTint', min: TINT_LIMITS[0], max: TINT_LIMITS[1], step: 0.05 },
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

// ---------------------------------------------------------------- the Adjust tab (package P6a)

/**
 * Saturation is the recipe's `colour`. Its -2 means black and white in photoEdits.ts, so the slider stops short of it:
 * a slider must never switch the photo to monochrome by surprise.
 */
export const SATURATION_LIMITS: readonly [number, number] = [-1.5, 1.5];
/** Sharpening only adds detail (a negative amount would blur), so it runs 0..2. */
export const SHARPEN_LIMITS: readonly [number, number] = [0, 2];

export type AdjustGroupId = 'light' | 'colour' | 'detail';

const spec = (field: SliderField, label: SliderSpec['label'], [min, max]: readonly [number, number], step = 0.05): SliderSpec => ({ field, label, min, max, step });

/** The 14 sliders of the Adjust tab in three groups, one open at a time (spec section 4). */
export const ADJUST_GROUPS: readonly { id: AdjustGroupId; sliders: readonly SliderSpec[] }[] = [
  {
    id: 'light',
    sliders: [
      spec('exposure', 'sliderExposure', EXPOSURE_LIMITS), spec('contrast', 'sliderContrast', TONE),
      spec('highlights', 'sliderHighlights', TONE), spec('shadows', 'sliderShadows', TONE),
      spec('whites', 'sliderWhites', TONE), spec('blacks', 'sliderBlacks', TONE),
    ],
  },
  {
    id: 'colour',
    sliders: [
      spec('warmth', 'sliderWarmth', WARMTH_LIMITS), spec('tint', 'sliderTint', TINT_LIMITS),
      spec('vibrance', 'sliderVibrance', TONE), spec('colour', 'adjSaturation', SATURATION_LIMITS),
    ],
  },
  {
    id: 'detail',
    sliders: [
      spec('denoiseOwn', 'sliderNoise', [0, 2]), spec('texture', 'adjTexture', TONE),
      spec('clarity', 'adjClarity', TONE), spec('sharpen', 'adjSharpen', SHARPEN_LIMITS),
    ],
  },
];

/** Every Adjust slider, in group order. */
export const ADJUST_SLIDERS: readonly SliderSpec[] = ADJUST_GROUPS.flatMap((group) => group.sliders);

/**
 * Highlights and Whites again, on the Auto tab as "Bright parts", so a too-bright subject can be pulled back without
 * leaving the tab you judge the photo on. The same specs as Adjust › Light (one slider, two places).
 */
export const BRIGHT_SLIDERS: readonly SliderSpec[] = ADJUST_GROUPS[0].sliders.filter((s) => s.field === 'highlights' || s.field === 'whites');
