import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** US English: only the words that differ from British English. */
export const enUS: AreaTranslation<typeof source> = {
  about: `Selects touching pixels of similar color and brightness to the spot you tap. It does not find or outline the subject.`,
  ready: `Tap an area on the photo. Touching pixels of similar color and brightness are selected.`,
  scopeNote: `Sky or background follows gentle changes of color, such as a sky. On a subject it can spread too far.`,
};
