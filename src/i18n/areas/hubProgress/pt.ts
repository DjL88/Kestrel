import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** European Portuguese. DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} por rever`,
  allDecided: `Tudo decidido`,
  edited: (n) => plural(n, { one: `${n} editada`, other: `${n} editadas` }),
  stillToReview: (n) => plural(n, { one: `Falta rever ${n} fotografia`, other: `Faltam rever ${n} fotografias` }),
  opensOnNext: `Abre na próxima fotografia por rever`,
};
