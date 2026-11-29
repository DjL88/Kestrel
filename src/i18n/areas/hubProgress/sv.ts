import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} att granska`,
  allDecided: `Allt är beslutat`,
  edited: (n) => `${n} redigerade`,
  stillToReview: (n) => plural(n, { one: `${n} foto kvar att granska`, other: `${n} foton kvar att granska` }),
  opensOnNext: `Öppnas vid nästa foto att granska`,
};
