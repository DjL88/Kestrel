import type { PhotoEdit } from './photoEdits';
import type { DenoiseZones } from './denoiseZones';
import type { LensCorrection } from './lensCorrection';
import type { Defringe, LateralCa } from './fringe';
import type { HealSpot } from './heal';
import { noiseStrength, ownDenoiseStrength } from './noiseReduction';

/**
 * What the Rust edit stage (crates/kestrel-edit) needs from a recipe to do exactly what `editStageRgb16` does: the noise
 * strengths resolved here, once, by the same functions the TypeScript stage calls, and the lens, fringe and heal settings
 * as stored. The Rust side checks each part the way the TypeScript does and skips an invalid one, as there.
 * Pure: the same on desktop, web and phones.
 */
export interface StageRecipe {
  /** `ownDenoiseStrength(edit)`, 0 to 1. */
  own: number;
  /** `noiseStrength(edit.denoise)`, 0 to 1. */
  chroma: number;
  /** 2 when the colour noise slider is past half way, as `editStageRgb16` chooses. */
  chromaRadius: 1 | 2;
  /** `noiseStrength(edit.denoiseLuminance)`, 0 to 1. */
  luma: number;
  zones?: DenoiseZones;
  lens?: LensCorrection;
  lensCentre?: { x: number; y: number; r?: number };
  lateralCa?: LateralCa;
  defringe?: Defringe;
  heal?: HealSpot[];
}

/** The stage's part of `edit` (with the lens centre `frameAndEditRgb16` passes), for the Rust stage. */
export function stageRecipe(edit: PhotoEdit, lens?: { x: number; y: number; r?: number }): StageRecipe {
  return {
    own: ownDenoiseStrength(edit),
    chroma: noiseStrength(edit.denoise),
    chromaRadius: (edit.denoise ?? 0) > 1 ? 2 : 1,
    luma: noiseStrength(edit.denoiseLuminance),
    ...(edit.denoiseZones ? { zones: edit.denoiseZones } : {}),
    ...(edit.lens ? { lens: edit.lens } : {}),
    ...(lens ? { lensCentre: lens } : {}),
    ...(edit.lateralCa ? { lateralCa: edit.lateralCa } : {}),
    ...(edit.defringe ? { defringe: edit.defringe } : {}),
    ...(edit.heal?.length ? { heal: edit.heal } : {}),
  };
}

/** True when the stage changes nothing (the Rust stage need not be asked). */
export const stageIsIdentity = (recipe: StageRecipe): boolean =>
  !recipe.own && !recipe.chroma && !recipe.luma && !Object.values(recipe.zones ?? {}).some((v) => typeof v === 'number' && v > 0)
  && !recipe.lens && !recipe.lateralCa && !recipe.defringe && !recipe.heal;
