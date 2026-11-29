import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} til gennemsyn`,
  allDecided: `Alt er besluttet`,
  edited: (n) => `${n} redigeret`,
  stillToReview: (n) => plural(n, { one: `${n} foto mangler gennemsyn`, other: `${n} fotos mangler gennemsyn` }),
  opensOnNext: `Åbner ved det næste foto til gennemsyn`,
};
