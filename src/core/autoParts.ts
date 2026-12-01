/**
 * InFlight V3 "Places": Auto's recipe as nine named parts, each with its own switch (spec section 4, "Auto parts").
 *
 * `autoDevelop` (src/core/autoDevelop.ts) returns one recipe. The Edit screen's Auto tab shows it line by line, one
 * switch per line, so the person can turn off exactly the part they do not want. This module only SPLITS and
 * RECOMBINES that recipe. It measures nothing and invents no values: every number comes from Auto's own recipe.
 *
 * The rules that make the switches trustworthy:
 *  - A switched-off part is removed before Strength is applied, so moving Strength never brings a part back.
 *  - The person's own hand changes are laid on top afterwards, unchanged, so they survive any switch or Strength move.
 *  - The background-denoise pair (`auto-denoise-background` then `auto-denoise`) is one part: both or neither, in that
 *    order, because the 16-bit renderer treats them as one region pair (denoiseRegions.ts).
 *  - A field Auto set that is not one of the eight parts is never hidden or dropped: it stays on, listed as `kept`.
 *
 * Pure: no DOM, no workers. Unit-tested in autoParts.test.ts.
 */
import { recipeAtStrength } from './autoDevelop';
import { DEFAULT_EDIT, type PhotoEdit } from './photoEdits';
import type { Mask } from './maskTypes';

export type AutoPartId = 'lift' | 'highlights' | 'cast' | 'points' | 'finish' | 'noise' | 'background' | 'subject' | 'separation';

/** In the order the Auto tab lists them. */
export const AUTO_PARTS: readonly AutoPartId[] = ['lift', 'highlights', 'cast', 'points', 'finish', 'noise', 'background', 'subject', 'separation'];

/** The global recipe fields each part owns. `background`, `subject` and `separation` own masks, not fields. */
export const AUTO_PART_FIELDS: Readonly<Record<AutoPartId, readonly (keyof PhotoEdit)[]>> = {
  lift: ['exposure', 'shadows'],
  // recoveryEv: the develop that brings blown highlights back (highlightRecovery.ts) belongs with Auto's highlights.
  highlights: ['highlights', 'rolloff', 'recoveryEv'],
  cast: ['warmth', 'tint'],
  points: ['blacks', 'whites'],
  finish: ['contrast', 'vibrance'],
  noise: ['denoiseOwn', 'denoise', 'denoiseLuminance'],
  background: [],
  subject: [],
  separation: [],
};

/** Auto's mask ids (autoDevelop.ts). The background pair is written background first. */
export const AUTO_DENOISE_MASK = 'auto-denoise';
export const AUTO_DENOISE_BACKGROUND_MASK = 'auto-denoise-background';
export const AUTO_SUBJECT_MASK = 'auto-subject';
/**
 * "Subject stands out" (owner, 1 Dec 2026): the background (the trusted subject inverted) made gently darker, so the
 * subject separates from it. autoDevelop adds it only on a trusted subject, and only when its own render check passes.
 */
export const AUTO_SEPARATION_MASK = 'auto-separation';
/** Every mask id Auto writes (the Masks tab and the "Changed" marks leave these to the Auto tab). */
export const AUTO_MASK_IDS: readonly string[] = [AUTO_DENOISE_MASK, AUTO_DENOISE_BACKGROUND_MASK, AUTO_SUBJECT_MASK, AUTO_SEPARATION_MASK];

/** The i18n key (V3 area) of each part's line on the Auto tab, e.g. "Exposure +1.7 EV: the subject was dark". */
export const AUTO_PART_REASON_KEYS: Readonly<Record<AutoPartId, string>> = {
  lift: 'autoPartLift',
  highlights: 'autoPartHighlights',
  cast: 'autoPartCast',
  points: 'autoPartPoints',
  finish: 'autoPartFinish',
  noise: 'autoPartNoise',
  background: 'autoPartBackground',
  subject: 'autoPartSubject',
  separation: 'autoPartSeparation',
};

/** British English drafts for the keys above, for the integrator to add to src/i18n/areas/v3 (edit.ts). */
export const AUTO_PART_WORDS_EN: Readonly<Record<string, string>> = {
  autoPartLift: 'Brighter: the subject was dark',
  autoPartHighlights: 'Bright parts kept: highlights eased',
  autoPartCast: 'Colour cast eased',
  autoPartPoints: 'Black and white points set',
  autoPartFinish: 'A little more contrast and colour',
  autoPartNoise: 'Noise reduced for the ISO',
  autoPartBackground: 'Extra noise reduction on the background',
  autoPartSubject: 'Subject lifted on its own',
  autoPartSeparation: 'Background a little darker, so the subject stands out',
};

const PART_OF_FIELD = new Map<keyof PhotoEdit, AutoPartId>(
  AUTO_PARTS.flatMap((part) => AUTO_PART_FIELDS[part].map((field) => [field, part] as const)),
);

/** The part a recipe field belongs to, or null when it is not one of Auto's parts. */
export function autoPartOfField(field: keyof PhotoEdit): AutoPartId | null {
  return PART_OF_FIELD.get(field) ?? null;
}

/** The part a mask belongs to, or null when it is not one of Auto's masks (it is then never switched). */
export function autoPartOfMask(mask: Pick<Mask, 'id'>): AutoPartId | null {
  if (mask.id === AUTO_DENOISE_MASK || mask.id === AUTO_DENOISE_BACKGROUND_MASK) return 'background';
  if (mask.id === AUTO_SUBJECT_MASK) return 'subject';
  if (mask.id === AUTO_SEPARATION_MASK) return 'separation';
  return null;
}

export function isAutoPartId(value: unknown): value is AutoPartId {
  return typeof value === 'string' && (AUTO_PARTS as readonly string[]).includes(value);
}

/** One line on the Auto tab: which part, the values Auto set for it, and its masks. */
export interface AutoPart {
  id: AutoPartId;
  /** The fields Auto set for this part (non-neutral only), exactly as Auto wrote them. */
  fields: Partial<PhotoEdit>;
  /** Auto's masks for this part, in recipe order. */
  masks: Mask[];
  reasonKey: string;
}

export interface AutoPartsSplit {
  /** Only the parts Auto actually used, in AUTO_PARTS order. A part Auto left neutral has no line. */
  parts: AutoPart[];
  /** Fields Auto set that are not one of the parts: kept on, never hidden. */
  kept: Partial<PhotoEdit>;
  /** Masks Auto wrote that are not one of the parts: kept on, never hidden. */
  keptMasks: Mask[];
}

const neutralOf = (field: string): unknown => (DEFAULT_EDIT as unknown as Record<string, unknown>)[field];

/** A field is "set" when it differs from its neutral value (absent, or DEFAULT_EDIT's). */
function isSet(field: string, value: unknown): boolean {
  if (value === undefined || value === null) return false;
  const neutral = neutralOf(field);
  if (typeof value === 'number') return Number.isFinite(value) && value !== (typeof neutral === 'number' ? neutral : 0);
  return true;
}

const copyMask = (mask: Mask): Mask => ({ ...mask, edit: { ...mask.edit } });

/** Split Auto's recipe into its parts. */
export function splitAutoParts(auto: PhotoEdit): AutoPartsSplit {
  const byPart = new Map<AutoPartId, AutoPart>();
  const part = (id: AutoPartId) => {
    let found = byPart.get(id);
    if (!found) { found = { id, fields: {}, masks: [], reasonKey: AUTO_PART_REASON_KEYS[id] }; byPart.set(id, found); }
    return found;
  };
  const kept: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(auto)) {
    if (field === 'masks' || !isSet(field, value)) continue;
    const id = autoPartOfField(field as keyof PhotoEdit);
    if (id) (part(id).fields as Record<string, unknown>)[field] = value;
    else kept[field] = value;
  }
  const keptMasks: Mask[] = [];
  for (const mask of auto.masks ?? []) {
    const id = autoPartOfMask(mask);
    if (id) part(id).masks.push(copyMask(mask));
    else keptMasks.push(copyMask(mask));
  }
  // The pair is one part only when whole; half a pair is kept as it is (never switched apart).
  const background = byPart.get('background');
  if (background && background.masks.length !== 2) {
    keptMasks.push(...background.masks);
    byPart.delete('background');
  }
  return { parts: AUTO_PARTS.flatMap((id) => byPart.get(id) ?? []), kept: kept as Partial<PhotoEdit>, keptMasks };
}

/** A clean list of switched-off parts: known ids only, once each, in AUTO_PARTS order. */
export function cleanOffParts(off: Iterable<unknown> | null | undefined): AutoPartId[] {
  const wanted = new Set<unknown>(off ?? []);
  return AUTO_PARTS.filter((id) => wanted.has(id));
}

/** Switch one part on or off in a list of switched-off parts. */
export function setPartOff(off: readonly AutoPartId[], part: AutoPartId, on: boolean): AutoPartId[] {
  const next = new Set(off);
  if (on) next.delete(part); else next.add(part);
  return cleanOffParts(next);
}

/** Auto's recipe with the switched-off parts taken out (each set back to neutral, their masks removed). */
export function recipeWithoutParts(auto: PhotoEdit, off: Iterable<AutoPartId>): PhotoEdit {
  const offSet = new Set(cleanOffParts(off));
  if (!offSet.size) return { ...auto, ...(auto.masks ? { masks: auto.masks.map(copyMask) } : {}) };
  const out: Record<string, unknown> = { ...auto };
  for (const id of offSet) {
    for (const field of AUTO_PART_FIELDS[id]) {
      const neutral = neutralOf(field);
      if (neutral === undefined) delete out[field]; else out[field] = neutral;
    }
  }
  const split = splitAutoParts(auto);
  const switchable = new Set(split.parts.flatMap((p) => p.masks.map((m) => m.id)));
  const masks = (auto.masks ?? []).filter((mask) => {
    const id = autoPartOfMask(mask);
    return !(id && offSet.has(id) && switchable.has(mask.id));
  }).map(copyMask);
  if (masks.length) out.masks = masks; else delete out.masks;
  return out as unknown as PhotoEdit;
}

/** The hand patch on top: its keys replace the recipe's; an undefined value removes the key (as the V3 engine does). */
export function layHandChanges(recipe: PhotoEdit, manual: Partial<PhotoEdit> | undefined): PhotoEdit {
  const next: Record<string, unknown> = { ...recipe };
  for (const [key, value] of Object.entries(manual ?? {})) {
    if (value === undefined) delete next[key]; else next[key] = value;
  }
  return next as unknown as PhotoEdit;
}

/**
 * What the photo shows: Auto without its switched-off parts, at `strength` (0..1), with the person's hand changes on
 * top. Strength 0 is the photo as shot plus hand changes; a switched-off part stays off at every strength.
 */
export function recipeWithParts(auto: PhotoEdit, strength: number, off: Iterable<AutoPartId>, manual?: Partial<PhotoEdit>): PhotoEdit {
  const s = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0;
  return layHandChanges(recipeAtStrength(recipeWithoutParts(auto, off), s), manual);
}

/** The Auto tab's peek line count ("Auto · 5 changes"): parts Auto used that are switched on. */
export function partsOnCount(auto: PhotoEdit, off: Iterable<AutoPartId>): number {
  const offSet = new Set(cleanOffParts(off));
  return splitAutoParts(auto).parts.filter((p) => !offSet.has(p.id)).length;
}
