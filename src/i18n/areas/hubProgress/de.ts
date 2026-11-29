import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} zu prüfen`,
  allDecided: `Alles entschieden`,
  edited: (n) => `${n} bearbeitet`,
  stillToReview: (n) => plural(n, { one: `${n} Foto noch zu prüfen`, other: `${n} Fotos noch zu prüfen` }),
  opensOnNext: `Öffnet beim nächsten Foto, das zu prüfen ist`,
};
