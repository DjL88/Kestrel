import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} da rivedere`,
  allDecided: `Tutto deciso`,
  edited: (n) => plural(n, { one: `${n} modificata`, other: `${n} modificate` }),
  stillToReview: (n) => `Ancora ${n} foto da rivedere`,
  opensOnNext: `Si apre sulla prossima foto da rivedere`,
};
