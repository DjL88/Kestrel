/**
 * InFlight's own recipe predictor: a small, readable model (a ridge line plus a few threshold steps per slider) that turns
 * image measurements and EXIF into bounded slider values. Trained locally on the owner's own edits by
 * scripts/recipe-predictor/; the coefficient file never ships with the source. No outside model, no pretrained weights.
 *
 * Pure and deterministic. NOT wired into Auto or any screen: it is a research module with tests, so a later step can call it
 * behind a preview flag once the evidence in the colour-sense report holds up on more of the owner's shoots.
 */

export const PREDICTABLE_SLIDERS = ['exposure', 'shadows', 'highlights', 'whites', 'blacks', 'contrast', 'warmth', 'tint', 'vibrance', 'colour'] as const;
export type PredictedSlider = (typeof PREDICTABLE_SLIDERS)[number];

export interface RecipeStump { f: number; t: number; lo: number; hi: number }
export interface SliderModel {
  intercept: number;
  /** One weight per feature, on standardised inputs. */
  coef: readonly number[];
  stumps: readonly RecipeStump[];
  /** The owner's own 5th and 95th percentile of this slider: a prediction never leaves this range. */
  min: number;
  max: number;
}
export interface RecipePredictorModel {
  version: 1;
  features: readonly string[];
  mean: readonly number[];
  scale: readonly number[];
  clipZ: number;
  sliders: Partial<Record<PredictedSlider, SliderModel>>;
}

export type RecipePrediction =
  | { kind: 'predicted'; values: Partial<Record<PredictedSlider, number>> }
  | { kind: 'unknown'; reason: string };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Shape check for a coefficient file read from disk. Anything else is treated as "no model". */
export function isRecipePredictorModel(m: unknown): m is RecipePredictorModel {
  if (!m || typeof m !== 'object') return false;
  const o = m as RecipePredictorModel;
  const n = Array.isArray(o.features) ? o.features.length : -1;
  if (o.version !== 1 || n < 1 || !Array.isArray(o.mean) || o.mean.length !== n || !Array.isArray(o.scale) || o.scale.length !== n) return false;
  if (!o.mean.every(finite) || !o.scale.every((s) => finite(s) && s > 0) || !finite(o.clipZ) || o.clipZ <= 0 || !o.sliders || typeof o.sliders !== 'object') return false;
  return Object.entries(o.sliders).every(([name, s]) =>
    (PREDICTABLE_SLIDERS as readonly string[]).includes(name) && !!s && finite(s.intercept) && Array.isArray(s.coef) && s.coef.length === n && s.coef.every(finite) &&
    Array.isArray(s.stumps) && s.stumps.every((t) => Number.isInteger(t.f) && t.f >= 0 && t.f < n && finite(t.t) && finite(t.lo) && finite(t.hi)) && finite(s.min) && finite(s.max) && s.min <= s.max);
}

/**
 * Predict bounded slider values. `strength` (0 to 1) scales every value toward zero so a caller can offer a lighter touch.
 * If any measurement the model needs is missing or not a number, the answer is "unknown", never a guess.
 */
export function predictRecipe(model: RecipePredictorModel, measurements: Readonly<Record<string, number | undefined>>, strength = 1): RecipePrediction {
  const z: number[] = [];
  for (let i = 0; i < model.features.length; i += 1) {
    const v = measurements[model.features[i]];
    if (!finite(v)) return { kind: 'unknown', reason: `Missing measurement: ${model.features[i]}` };
    z.push(Math.max(-model.clipZ, Math.min(model.clipZ, (v - model.mean[i]) / model.scale[i])));
  }
  const k = Math.max(0, Math.min(1, finite(strength) ? strength : 1));
  const values: Partial<Record<PredictedSlider, number>> = {};
  for (const [name, s] of Object.entries(model.sliders) as [PredictedSlider, SliderModel][]) {
    let y = s.intercept;
    for (let i = 0; i < z.length; i += 1) y += s.coef[i] * z[i];
    for (const t of s.stumps) y += z[t.f] <= t.t ? t.lo : t.hi;
    values[name] = Math.max(s.min, Math.min(s.max, y)) * k;
  }
  return { kind: 'predicted', values };
}
