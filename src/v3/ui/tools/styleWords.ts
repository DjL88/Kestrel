/** How a style is named and described on screen (Styles and its Library), in the person's language, never colour alone. */
import type { AreaPlan, StyleArea } from '../../../core/styleAreas';
import type { Style, StyleGenre } from '../../../core/styles';
import { T, say, type TextKey } from '../text';

export const genreWord = (genre: StyleGenre): string =>
  T[`genre${genre.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join('')}` as TextKey];

export function sourceWord(style: Style): string {
  if (style.source === 'mine') return T.stylesMine;
  if (style.source === 'community') return say('stylesCommunity', { people: style.people ?? 0 });
  if (style.source === 'library') return T.stylesLibrarySource;
  return T.stylesBuiltIn;
}

/** The built-in area styles' names, in the person's language (their `name` is the British English fallback). */
const AREA_STYLE_NAMES: Readonly<Record<string, TextKey>> = {
  'built-in:areas:dramatic-sky': 'styleAreaDramaticSky',
  'built-in:areas:subject-pop': 'styleAreaSubjectPop',
  'built-in:areas:soft-background': 'styleAreaSoftBackground',
};
export const styleName = (style: Style) => (AREA_STYLE_NAMES[style.id] ? T[AREA_STYLE_NAMES[style.id]] : style.name);

export const AREA_WORDS: Readonly<Record<StyleArea, TextKey>> = { subject: 'styleAreaSubject', background: 'styleAreaBackground', sky: 'styleAreaSky' };

/** "Adjusts: subject, background" for a style with areas, in words. */
export const areasLine = (style: Style) =>
  style.areas?.length ? say('styleAreasLine', { areas: style.areas.map((s) => T[AREA_WORDS[s.area]]).join(', ') }) : '';

export const SKIP_WORDS: Readonly<Record<AreaPlan['skipped'][number]['reason'], TextKey>> = {
  noSubject: 'styleAreaSkipNoSubject', lowConfidence: 'styleAreaSkipLowConfidence', full: 'styleAreaSkipFull', invalid: 'styleAreaSkipInvalid',
};
