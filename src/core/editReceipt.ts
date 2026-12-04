/**
 * X7 edit receipt: a readable plain-text sidecar saved next to an exported photo, only when the person ticks
 * "Save edit summary" in Share › Save. It lists the recorded recipe without claiming every export operation is recorded. It is a new
 * file beside the export; the original is never read for it, written, moved or renamed.
 */
import type { PictureEvidence } from './evidenceBadges';

export interface EditReceiptInput {
  photoName: string;
  /** The recipe as the engine holds it (null when no recipe was recorded). */
  recipe: unknown;
  formats: readonly string[];
  picture: PictureEvidence;
  savedAt: Date;
}

export interface EditReceiptWords {
  title: string;
  photo: string;
  saved: string;
  formats: string;
  source: string;
  picture: Readonly<Record<PictureEvidence, string>>;
  promise: string;
  changes: string;
  technical: string;
  none: string;
  sliders: ReadonlyMap<string, string>;
  number: (value: number) => string;
}

/** A recipe flattened to "path: value" lines, in a stable order; defaults (0, false, null, empty) are left out. */
export function recipeLines(recipe: unknown, prefix = ''): string[] {
  if (recipe === null || recipe === undefined) return [];
  if (typeof recipe !== 'object') {
    if (recipe === 0 || recipe === false || recipe === '') return [];
    return [`${prefix}: ${typeof recipe === 'number' ? String(Math.round(recipe * 1000) / 1000) : String(recipe)}`];
  }
  if (Array.isArray(recipe)) {
    if (!recipe.length) return [];
    if (recipe.every((v) => typeof v !== 'object' || v === null)) return [`${prefix}: ${recipe.join(', ')}`];
    return recipe.flatMap((v, i) => recipeLines(v, `${prefix}[${i + 1}]`));
  }
  return Object.keys(recipe as Record<string, unknown>).sort()
    .flatMap((key) => recipeLines((recipe as Record<string, unknown>)[key], prefix ? `${prefix}.${key}` : key));
}

/** Show familiar slider names first. Keep advanced and unrecognised recipe data verbatim, in its own section. */
export function editReceiptText(input: EditReceiptInput, words: EditReceiptWords): string {
  const readable: string[] = [];
  const technical: string[] = [];
  const recipe = input.recipe;
  if (recipe && typeof recipe === 'object' && !Array.isArray(recipe)) {
    const entries = recipe as Record<string, unknown>;
    for (const [key, label] of words.sliders) {
      const value = entries[key];
      if (typeof value === 'number' && Number.isFinite(value) && value !== 0) readable.push(`${label}: ${words.number(value)}`);
    }
    for (const key of Object.keys(entries).sort()) {
      const value = entries[key];
      if (words.sliders.has(key) && typeof value === 'number' && Number.isFinite(value)) continue;
      technical.push(...recipeLines(value, key));
    }
  } else {
    technical.push(...recipeLines(recipe));
  }
  return [
    words.title,
    `${words.photo}: ${input.photoName}`,
    `${words.saved}: ${input.savedAt.toISOString()}`,
    `${words.formats}: ${input.formats.join(', ')}`,
    `${words.source}: ${words.picture[input.picture]}`,
    words.promise,
    '',
    ...(readable.length ? [words.changes, ...readable.map((line) => `  ${line}`)] : []),
    ...(technical.length ? [...(readable.length ? [''] : []), words.technical, ...technical.map((line) => `  ${line}`)] : []),
    ...(!readable.length && !technical.length ? [words.none] : []),
    '',
  ].join('\n');
}

/** "<photo stem> edit receipt.txt" — never the original's own name. */
export function editReceiptName(photoName: string): string {
  return `${photoName.replace(/\.[^.]+$/, '') || 'photo'} edit receipt.txt`;
}
