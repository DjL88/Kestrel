/**
 * The Auto tab's lines and the drafts its switches and Strength show at once (pure; autoLines.test.ts).
 *
 * Every number comes from Auto's own recipe (src/core/autoParts.ts splits it); nothing is invented. A line says what
 * changed and why ("Exposure +0.6 · Brighter: the subject was dark") and carries its own switch. The draft of a switch
 * or Strength move is `recipeWithParts` with the person's hand changes laid on top, the same recipe the engine then
 * renders exactly, so the picture never jumps when the exact render lands.
 */
import { AUTO_PART_FIELDS, cleanOffParts, recipeWithParts, splitAutoParts, type AutoPartId } from '../../core/autoParts';
import type { PhotoEdit } from '../../core/photoEdits';

export interface AutoLine {
  part: AutoPartId;
  on: boolean;
  /** i18n key of the short name ("Exposure", "Noise"). */
  titleKey: string;
  /** The main value Auto set, as the person reads it, or null when the part has no single number (a mask). */
  value: { kind: 'signed' | 'percent'; amount: number } | null;
  /** i18n key of the reason (autoParts' AUTO_PART_REASON_KEYS). */
  reasonKey: string;
}

/** The short name of each part, in the `v3` words. */
export const AUTO_TITLE_KEYS: Readonly<Record<AutoPartId, string>> = {
  lift: 'autoTitleLift', highlights: 'autoTitleHighlights', cast: 'autoTitleCast', points: 'autoTitlePoints',
  finish: 'autoTitleFinish', noise: 'autoTitleNoise', background: 'autoTitleBackground', subject: 'autoTitleSubject',
  separation: 'autoTitleSeparation',
};

/** The field whose value a part's line shows, first that Auto set. */
const MAIN_FIELDS: Readonly<Record<AutoPartId, readonly (keyof PhotoEdit)[]>> = {
  lift: ['exposure', 'shadows'],
  highlights: ['highlights', 'rolloff'],
  cast: ['warmth', 'tint'],
  points: ['blacks', 'whites'],
  finish: ['contrast', 'vibrance'],
  noise: ['denoiseOwn', 'denoise', 'denoiseLuminance'],
  background: [],
  subject: [],
  separation: [],
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The lines for a photo: only the parts Auto used, in the fixed order, each with whether it is switched on. */
export function autoLines(auto: PhotoEdit | null | undefined, state: readonly { part: AutoPartId; on: boolean }[] | undefined): AutoLine[] {
  if (!auto) return [];
  const on = new Map((state ?? []).map((s) => [s.part, s.on]));
  return splitAutoParts(auto).parts.map((part) => {
    const field = MAIN_FIELDS[part.id].find((f) => finite((part.fields as Record<string, unknown>)[f]));
    const amount = field ? (part.fields as Record<string, number>)[field] : null;
    const isNoise = part.id === 'noise';
    return {
      part: part.id,
      on: on.get(part.id) ?? true,
      titleKey: AUTO_TITLE_KEYS[part.id],
      // Own denoise runs 0..2 (2 = the strongest); said as a percentage of the strongest.
      value: amount === null ? null : isNoise ? { kind: 'percent', amount: Math.round((amount / 2) * 100) } : { kind: 'signed', amount },
      reasonKey: part.reasonKey,
    };
  });
}

/** Parts switched off, from the engine's state list. */
export function offParts(state: readonly { part: AutoPartId; on: boolean }[] | undefined): AutoPartId[] {
  return cleanOffParts((state ?? []).filter((s) => !s.on).map((s) => s.part));
}

const same = (a: unknown, b: unknown) => (finite(a) && finite(b) ? Math.abs(a - b) < 1e-9 : JSON.stringify(a) === JSON.stringify(b));

/**
 * The person's hand changes, read back from the current recipe: every field that differs from what Auto alone (its
 * switched-on parts at this strength) would give. A field the person put back to Auto's value is not a hand change.
 */
export function handChanges(recipe: PhotoEdit | null | undefined, auto: PhotoEdit, strength: number, off: readonly AutoPartId[]): Partial<PhotoEdit> {
  if (!recipe) return {};
  const base = recipeWithParts(auto, strength, off) as unknown as Record<string, unknown>;
  const now = recipe as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(now)])) {
    if (!same(base[key], now[key])) out[key] = now[key];
  }
  return out as Partial<PhotoEdit>;
}

/** What the photo shows with `strength` and these parts switched off, hand changes kept on top. */
export function autoDraft(auto: PhotoEdit, strength: number, off: readonly AutoPartId[], hand: Partial<PhotoEdit>): PhotoEdit {
  return recipeWithParts(auto, strength, off, hand);
}

/** Every part's fields, for "Turn all off": the parts Auto used. */
export const usedParts = (lines: readonly AutoLine[]): AutoPartId[] => lines.map((l) => l.part);

/** True when switching this part changes the global recipe (not only a mask). */
export const partHasFields = (part: AutoPartId) => AUTO_PART_FIELDS[part].length > 0;
