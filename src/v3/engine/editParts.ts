/**
 * "Apply edits to selected…" (owner, 1 Dec 2026: "apply edits in bulk if wanted"): which parts of one photo's edit are
 * copied to others. The groups follow Edit › Adjust (Light, Colour, Detail) plus local areas, spot fixes and the crop.
 * Crop and format, local areas and spot fixes belong to one picture, so they are off unless the person ticks them.
 *
 * Every recipe field is in exactly one part (the Record type makes a new field a compile error until it is placed),
 * and Auto's own part switches follow the part they change. Pure: the engine's `copyEditTo` uses it.
 */
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import type { V3AutoPart } from '../contract';

export type EditPart = 'light' | 'colour' | 'detail' | 'masks' | 'heal' | 'crop';

export const EDIT_PARTS: readonly EditPart[] = ['light', 'colour', 'detail', 'masks', 'heal', 'crop'];

/** Ticked when "Apply edits to selected…" opens: the look, never the frame or what was drawn on one picture. */
export const DEFAULT_EDIT_PARTS: readonly EditPart[] = ['light', 'colour', 'detail'];

/** The part each recipe field belongs to. */
export const FIELD_PART: Readonly<Record<keyof PhotoEdit, EditPart>> = {
  exposure: 'light', brightness: 'light', contrast: 'light', highlights: 'light', shadows: 'light', whites: 'light', blacks: 'light',
  rolloff: 'light', curve: 'light', dehaze: 'light', vignette: 'light', glow: 'light', zoomBurst: 'light', recoveryEv: 'light',
  warmth: 'colour', tint: 'colour', colour: 'colour', vibrance: 'colour', mixer: 'colour', grade: 'colour', channelCurves: 'colour',
  calibration: 'colour', whiteBalance: 'colour', lut: 'colour',
  texture: 'detail', clarity: 'detail', sharpen: 'detail', captureSharpen: 'detail', deblur: 'detail', denoise: 'detail',
  denoiseLuminance: 'detail', denoiseZones: 'detail', denoiseOwn: 'detail', trueDetailAi: 'detail', upscale: 'detail', lens: 'detail',
  lateralCa: 'detail', defringe: 'detail', grain: 'detail',
  masks: 'masks', heal: 'heal',
};

/** The part each of Auto's switches changes (contract.ts V3AutoPart). */
export const AUTO_PART_GROUP: Readonly<Record<V3AutoPart, EditPart>> = {
  lift: 'light', highlights: 'light', points: 'light', finish: 'light', cast: 'colour', noise: 'detail', background: 'detail', subject: 'masks', separation: 'masks',
};

/** Fields measured on one photo's own file, kept by each photo however the parts are copied. */
const PER_PHOTO = new Set<string>(['recoveryEv']);

/** A field the table does not know is treated as part of the look's light, so it is never silently dropped or forced. */
export const partOfField = (field: string): EditPart => (FIELD_PART as Record<string, EditPart>)[field] ?? 'light';

export function cleanParts(parts: readonly string[] | null | undefined): EditPart[] {
  return EDIT_PARTS.filter((part) => parts?.includes(part));
}

/**
 * The target's hand changes after copying the chosen parts from the source: the target keeps its own changes in the parts
 * not chosen, and takes the source's (or none) in the parts chosen.
 */
export function mergeManual(target: Partial<PhotoEdit> | undefined, source: Partial<PhotoEdit> | undefined, parts: readonly EditPart[]): Partial<PhotoEdit> {
  const chosen = new Set(parts);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(target ?? {})) if (!chosen.has(partOfField(key)) || PER_PHOTO.has(key)) out[key] = value;
  // The highlight recovery's offset is measured on each photo's own sensor data (highlightRecovery.ts): never copied.
  for (const [key, value] of Object.entries(source ?? {})) if (chosen.has(partOfField(key)) && value !== undefined && !PER_PHOTO.has(key)) out[key] = structuredClone(value);
  return out as Partial<PhotoEdit>;
}

/** Auto parts switched off after copying: the target's own for parts not chosen, the source's for parts chosen. */
export function mergeOff(target: readonly V3AutoPart[] | undefined, source: readonly V3AutoPart[] | undefined, parts: readonly EditPart[]): V3AutoPart[] {
  const chosen = new Set(parts);
  const keep = (target ?? []).filter((part) => !chosen.has(AUTO_PART_GROUP[part]));
  const take = (source ?? []).filter((part) => chosen.has(AUTO_PART_GROUP[part]));
  return [...new Set([...keep, ...take])];
}

/**
 * A photo with no Auto edit: its recipe after its hand changes go from `before` to `after`. A hand change that goes
 * returns to the base value (exposure, warmth and colour back to 0, which the renderer needs); an optional field is
 * taken off. A required field is never left missing.
 */
export function recipeWithManual(recipe: PhotoEdit, before: Partial<PhotoEdit> | undefined, after: Partial<PhotoEdit>): PhotoEdit {
  const next: Record<string, unknown> = { ...recipe };
  const base = DEFAULT_EDIT as unknown as Record<string, unknown>;
  for (const key of Object.keys(before ?? {})) {
    if (key in after) continue;
    if (key in base) next[key] = structuredClone(base[key]);
    else delete next[key];
  }
  for (const [key, value] of Object.entries(after)) if (value !== undefined) next[key] = structuredClone(value);
  return next as unknown as PhotoEdit;
}
