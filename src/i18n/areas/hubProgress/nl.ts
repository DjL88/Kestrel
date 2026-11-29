import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} te beoordelen`,
  allDecided: `Alles besloten`,
  edited: (n) => `${n} bewerkt`,
  stillToReview: (n) => plural(n, { one: `Nog ${n} foto te beoordelen`, other: `Nog ${n} foto’s te beoordelen` }),
  opensOnNext: `Opent bij de volgende foto om te beoordelen`,
};
