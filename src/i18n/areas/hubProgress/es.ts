import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} por revisar`,
  allDecided: `Todo decidido`,
  edited: (n) => plural(n, { one: `${n} editada`, other: `${n} editadas` }),
  stillToReview: (n) => plural(n, { one: `Queda ${n} foto por revisar`, other: `Quedan ${n} fotos por revisar` }),
  opensOnNext: `Se abre en la siguiente foto por revisar`,
};
