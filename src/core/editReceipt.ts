/**
 * X7 edit receipt: a readable plain-text sidecar saved next to an exported photo, only when the person ticks
 * "Edit receipt" in Share › Save. It lists the reversible recipe and states that no pixels were generated. It is a new
 * file beside the export; the original is never read for it, written, moved or renamed.
 */
export interface EditReceiptInput {
  photoName: string;
  /** The recipe as the engine holds it (null when the photo was saved as shot). */
  recipe: unknown;
  format: string;
  /** Where the picture came from (see evidenceBadges): 'raw-decoded', 'embedded-preview', 'picture-file'. */
  picture: string;
  savedAt: Date;
}

const NO_GENERATED = 'No generated pixels: every pixel comes from the original, changed only by the adjustments listed below.';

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

const PICTURE_WORDS: Record<string, string> = {
  'raw-decoded': 'RAW decoded from the sensor data',
  'embedded-preview': "the camera's embedded preview (not the RAW sensor data)",
  'picture-file': 'the picture file itself',
};

export function editReceiptText(input: EditReceiptInput): string {
  const lines = recipeLines(input.recipe);
  return [
    'Kestrel edit receipt',
    `Photo: ${input.photoName}`,
    `Saved: ${input.savedAt.toISOString()}`,
    `File type: ${input.format}`,
    `Developed from: ${PICTURE_WORDS[input.picture] ?? 'unknown'}`,
    NO_GENERATED,
    'The original file was not changed. The recipe is reversible and stays in Kestrel.',
    '',
    'Recipe:',
    ...(lines.length ? lines.map((line) => `  ${line}`) : ['  None (saved as shot)']),
    '',
  ].join('\n');
}

/** "<photo stem> edit receipt.txt" — never the original's own name. */
export function editReceiptName(photoName: string): string {
  return `${photoName.replace(/\.[^.]+$/, '') || 'photo'} edit receipt.txt`;
}
