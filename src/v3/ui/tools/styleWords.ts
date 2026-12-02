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

/** Match shipped ids, never names: equal display names do not make two recipes the same. */
const BUILT_IN_STYLE_NAMES: Readonly<Record<string, TextKey>> = {
  'built-in:birds-in-flight:natural': 'styleBuiltInNatural',
  'built-in:birds-in-flight:punchy': 'styleBuiltInWildlife',
  'built-in:birds-in-flight:airy': 'styleBuiltInAirySky',
  'built-in:perched-birds:natural': 'styleBuiltInNatural',
  'built-in:perched-birds:punchy': 'styleBuiltInWildlife',
  'built-in:perched-birds:soft-bokeh': 'styleBuiltInSoftQuiet',
  'built-in:mammals:natural': 'styleBuiltInNatural',
  'built-in:mammals:punchy': 'styleBuiltInWildlife',
  'built-in:mammals:woodland': 'styleBuiltInWoodland',
  'built-in:macro:natural': 'styleBuiltInNatural',
  'built-in:macro:jewel': 'styleBuiltInJewel',
  'built-in:macro:soft-light': 'styleBuiltInSoftLight',
  'built-in:landscape:natural': 'styleBuiltInNatural',
  'built-in:landscape:rich': 'styleBuiltInRichLandscape',
  'built-in:landscape:moody': 'styleBuiltInMoodyLandscape',
  'built-in:golden-hour:natural': 'styleBuiltInNatural',
  'built-in:golden-hour:warm-glow': 'styleBuiltInWarmGlow',
  'built-in:golden-hour:deep-dusk': 'styleBuiltInDusk',
  'built-in:portrait:natural': 'styleBuiltInNatural',
  'built-in:portrait:soft': 'styleBuiltInSoftPortrait',
  'built-in:portrait:warm-skin': 'styleBuiltInWarmClear',
  'built-in:street:natural': 'styleBuiltInNatural',
  'built-in:street:gritty': 'styleBuiltInGritty',
  'built-in:street:mono-street': 'styleBuiltInMono',
  'built-in:architecture:natural': 'styleBuiltInNatural',
  'built-in:architecture:crisp': 'styleBuiltInCrisp',
  'built-in:architecture:dramatic': 'styleBuiltInDramaticSky',
  'built-in:night-astro:natural': 'styleBuiltInNatural',
  'built-in:night-astro:clear-sky': 'styleBuiltInClearSky',
  'built-in:night-astro:deep-night': 'styleBuiltInDeepNight',
  'built-in:sport:natural': 'styleBuiltInNatural',
  'built-in:sport:action': 'styleBuiltInAction',
  'built-in:sport:floodlit': 'styleBuiltInFloodlit',
  'built-in:aircraft-motorsport:natural': 'styleBuiltInNatural',
  'built-in:aircraft-motorsport:punchy': 'styleBuiltInMachine',
  'built-in:aircraft-motorsport:clean-sky': 'styleBuiltInCleanSky',
  'built-in:food:natural': 'styleBuiltInNatural',
  'built-in:food:fresh': 'styleBuiltInFresh',
  'built-in:food:rustic': 'styleBuiltInWarmRustic',
  'built-in:product:natural': 'styleBuiltInNatural',
  'built-in:product:clean': 'styleBuiltInProduct',
  'built-in:product:studio-drama': 'styleBuiltInStudio',
  'built-in:areas:dramatic-sky': 'styleAreaDramaticSky',
  'built-in:areas:subject-pop': 'styleAreaSubjectPop',
  'built-in:areas:soft-background': 'styleAreaSoftBackground',
};
export function styleName(style: Style, words = T): string {
  const key = style.source === 'built-in' && Object.hasOwn(BUILT_IN_STYLE_NAMES, style.id) ? BUILT_IN_STYLE_NAMES[style.id] : undefined;
  return key ? words[key] : style.name;
}

export const AREA_WORDS: Readonly<Record<StyleArea, TextKey>> = { subject: 'styleAreaSubject', background: 'styleAreaBackground', sky: 'styleAreaSky' };

/** "Adjusts: subject, background" for a style with areas, in words. */
export const areasLine = (style: Style) =>
  style.areas?.length ? say('styleAreasLine', { areas: style.areas.map((s) => T[AREA_WORDS[s.area]]).join(', ') }) : '';

export const SKIP_WORDS: Readonly<Record<AreaPlan['skipped'][number]['reason'], TextKey>> = {
  noSubject: 'styleAreaSkipNoSubject', lowConfidence: 'styleAreaSkipLowConfidence', full: 'styleAreaSkipFull', invalid: 'styleAreaSkipInvalid',
};
