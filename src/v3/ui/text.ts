/**
 * Every word V3 shows, in the session's language (chosen the same way as V2: the saved choice, else British English).
 * The words live in `src/i18n/areas/v3`; screens use `T.key` for plain words and `say('key', { n })` for words with
 * placeholders. Keys that arrive from the engine (reasons, steps, messages) go through `known`, so an unknown key is
 * never shown to a person as code.
 */
import { v3Text } from '../../i18n/areas/v3';
import type { source } from '../../i18n/areas/v3/source';
import { language } from '../../i18n/messages';
import { fill, signed, type FillValues } from './format';

export type TextKey = keyof typeof source;

export const T = v3Text;

const numbers = new Intl.NumberFormat(language);
const decimals = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });

/** A whole number in the session's language (1,000 / 1 000 / 1.000). */
export const num = (n: number) => numbers.format(n);

/** A word with its placeholders filled; numbers get the language's separators. */
export function say(key: TextKey, values: FillValues = {}): string {
  return fill(T[key], values, num);
}

/** A key from the engine or core, if the `v3` words have it. */
export function known(key: string | null | undefined): string | null {
  if (!key) return null;
  const words = T as unknown as Record<string, unknown>;
  const value = words[key];
  return typeof value === 'string' ? value : null;
}

/** The Edit button for the picks: "Edit 1 pick" / "Edit 3 picks". */
export function editPicksLabel(n: number): string {
  return n === 1 ? T.editPicksCountOne : say('editPicksCount', { count: n });
}

/** "1 photo" / "1,200 photos". */
export function photoCount(n: number): string {
  return n === 1 ? T.photoCountOne : say('photoCountOther', { count: n });
}

/** A step or slider value with its sign, in the session's language. */
export const signedValue = (value: number) => signed(value, (n) => decimals.format(n));

export const percent = (value: number) => say('percent', { value: Math.round(value) });
