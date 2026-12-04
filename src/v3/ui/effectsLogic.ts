/**
 * Pure rules behind Edit › More › Colour grading and Effects (owner, 1 Dec 2026: V2's capability back, simpler). The
 * recipe already carries `grade`, `dehaze`, `vignette` and `grain` (src/core/photoEdits.ts) and every renderer draws them;
 * only the controls were missing in V3.
 *
 * The sliders use V2's scale (0..100 or -100..100) and V2's own mapping to the recipe (`editToRecipe` and
 * `applyRecipePatch` in src/v2/engineClient/recipeMap.ts), imported unchanged, so a value set in V3 means exactly what
 * it meant in V2: the same defaults (vignette size 50, feather 50, grain size 25), the same clamps, and "off" stored
 * as no field at all. No DOM and no engine: the tool components call these and make one engine call per release.
 */
import { gradeHueFamily, isNeutralGrade, type GradeHueFamily } from '../../core/colourGrade';
import { DEFAULT_GLOW_SIZE, hasGlow } from '../../core/glow';
import type { PhotoEdit } from '../../core/photoEdits';
import { hasZoomBurst } from '../../core/zoomBurstEdit';
import { applyRecipePatch, DEFAULT_GRAIN_SIZE, DEFAULT_VIGNETTE_FEATHER, DEFAULT_VIGNETTE_SIZE, editToRecipe } from '../../v2/engineClient/recipeMap';
import type { ColourGradeRecipe, EditRecipe } from '../../v2/ui/contract';

export { DEFAULT_GLOW_SIZE };
export { DEFAULT_GRAIN_SIZE, DEFAULT_VIGNETTE_FEATHER, DEFAULT_VIGNETTE_SIZE };

/** The recipe fields these two tools own. A patch always names all of them it changed, absent meaning removed. */
export const GRADE_FIELDS = ['grade'] as const satisfies readonly (keyof PhotoEdit)[];
export const EFFECT_FIELDS = ['dehaze', 'vignette', 'grain', 'glow', 'zoomBurst'] as const satisfies readonly (keyof PhotoEdit)[];

/** V2's slider values for a recipe (V2's own mapping). */
export const v2Values = (recipe: PhotoEdit | null | undefined): EditRecipe => editToRecipe(recipe ?? undefined);

/**
 * The recipe patch for a change made on V2's scale, holding only `fields`: each is the new value, or undefined when V2's
 * mapping removed it (a field set to off is stored as no field, so the engine deletes it).
 */
export function finishPatch(recipe: PhotoEdit, change: Partial<EditRecipe>, fields: readonly (keyof PhotoEdit)[]): Partial<PhotoEdit> {
  const next = applyRecipePatch(recipe, change).edit as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const field of fields) out[field] = next[field];
  return out as Partial<PhotoEdit>;
}

/** The recipe with a patch laid on (undefined removes): Colour grading's GPU draft while a slider moves. Effects has no draft (EffectsTool.tsx). */
export function withPatch(recipe: PhotoEdit, patch: Partial<PhotoEdit>): PhotoEdit {
  const out: Record<string, unknown> = { ...recipe };
  for (const [key, value] of Object.entries(patch)) { if (value === undefined) delete out[key]; else out[key] = value; }
  return out as unknown as PhotoEdit;
}

// ---------------------------------------------------------------- colour grading

export const GRADE_RANGES = ['shadows', 'midtones', 'highlights'] as const;
export type GradeRange = (typeof GRADE_RANGES)[number];
export type GradeKey = 'hue' | 'amount';
/** Choosing a hue for a range with no strength gives it this strength, so the choice shows at once (as in V2). */
export const GRADE_STARTING_STRENGTH = 25;
export const NEUTRAL_GRADE: ColourGradeRecipe = { shadows: { hue: 0, amount: 0 }, midtones: { hue: 0, amount: 0 }, highlights: { hue: 0, amount: 0 }, balance: 0 };

export const gradeOf = (recipe: PhotoEdit | null | undefined): ColourGradeRecipe => v2Values(recipe).colourGrade ?? NEUTRAL_GRADE;

/** The grade with one range's hue or strength set. */
export function withGradeValue(grade: ColourGradeRecipe, range: GradeRange, key: GradeKey, value: number): ColourGradeRecipe {
  const current = grade[range];
  const next = { ...current, [key]: value };
  if (key === 'hue' && current.amount === 0 && value !== current.hue) next.amount = GRADE_STARTING_STRENGTH;
  return { ...grade, [range]: next };
}

export const rangeChanged = (grade: ColourGradeRecipe, range: GradeRange): boolean => grade[range].amount > 0;

/** The recipe patch for a whole grade on V2's scale (a grade with no strength anywhere and no balance is removed). */
export const gradePatch = (recipe: PhotoEdit, grade: ColourGradeRecipe | undefined): Partial<PhotoEdit> =>
  finishPatch(recipe, { colourGrade: grade }, GRADE_FIELDS);

/** The named colour family of a hue ("red", "aqua"…), so a hue is always said in words, never by colour alone. */
export const hueFamily = (hue: number): GradeHueFamily => gradeHueFamily(hue);

// ---------------------------------------------------------------- effects

export interface EffectValues {
  dehaze: number;
  vignette: number;
  vignetteSize: number;
  vignetteFeather: number;
  grain: number;
  grainSize: number;
  grainRoughness: number;
  /** Glow (src/core/glow.ts) is V3's own: 0..100 for amount and size, stored as 0..1. */
  glow: number;
  glowSize: number;
  /** Zoom burst (src/core/zoomBurstEdit.ts): 0..100, stored as 0..1. */
  zoomBurst: number;
}
export type EffectKey = keyof EffectValues;

/** The Effects sliders' values (V2's scale), with V2's defaults where a field is absent. */
export function effectValues(recipe: PhotoEdit | null | undefined): EffectValues {
  const v = v2Values(recipe);
  return {
    dehaze: v.dehaze ?? 0,
    vignette: v.vignette ?? 0,
    vignetteSize: v.vignetteSize ?? DEFAULT_VIGNETTE_SIZE,
    vignetteFeather: v.vignetteFeather ?? DEFAULT_VIGNETTE_FEATHER,
    grain: v.grain ?? 0,
    grainSize: v.grainSize ?? DEFAULT_GRAIN_SIZE,
    grainRoughness: v.grainRoughness ?? 0,
    glow: Math.round((recipe?.glow?.amount ?? 0) * 100),
    glowSize: Math.round((recipe?.glow?.size ?? DEFAULT_GLOW_SIZE) * 100),
    zoomBurst: Math.round((recipe?.zoomBurst?.amount ?? 0) * 100),
  };
}

/** The recipe patch for one Effects slider. */
export function effectPatch(recipe: PhotoEdit, key: EffectKey, value: number): Partial<PhotoEdit> {
  if (key === 'zoomBurst') {
    const amount = Math.min(100, Math.max(0, Math.round(value))) / 100;
    return { zoomBurst: amount > 0 ? { amount } : undefined };
  }
  if (key === 'glow' || key === 'glowSize') {
    const v = Math.min(100, Math.max(0, Math.round(value))) / 100;
    const amount = key === 'glow' ? v : recipe.glow?.amount ?? 0;
    const size = key === 'glowSize' ? v : recipe.glow?.size ?? DEFAULT_GLOW_SIZE;
    // Off is stored as no field at all, like vignette and grain.
    return { glow: amount > 0 ? { amount, size } : undefined };
  }
  return finishPatch(recipe, { [key]: value }, EFFECT_FIELDS.filter((f) => f !== 'glow' && f !== 'zoomBurst'));
}

/** Vignette shape (size, feather) only does anything once there is a vignette; grain size and roughness once there is grain. */
export const vignetteOn = (recipe: PhotoEdit | null | undefined): boolean => Boolean(recipe?.vignette);
export const glowOn = (recipe: PhotoEdit | null | undefined): boolean => hasGlow(recipe?.glow);
export const grainOn = (recipe: PhotoEdit | null | undefined): boolean => Boolean(recipe?.grain);

/** Back to none: no vignette at all (V2's "Reset vignette" also kept no colour, blur or shape). */
export const noVignettePatch = (): Partial<PhotoEdit> => ({ vignette: undefined });

// ---------------------------------------------------------------- "Changed" in the More list

export const gradeChanged = (recipe: PhotoEdit | null | undefined): boolean => Boolean(recipe?.grade) && !isNeutralGrade(recipe!.grade);
export const effectsChanged = (recipe: PhotoEdit | null | undefined): boolean =>
  Boolean(recipe && (recipe.dehaze || recipe.vignette || recipe.grain || hasGlow(recipe.glow) || hasZoomBurst(recipe.zoomBurst)));
