import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} à trier`,
  allDecided: `Tout est décidé`,
  edited: (n) => plural(n, { one: `${n} retouchée`, other: `${n} retouchées` }),
  stillToReview: (n) => plural(n, { one: `${n} photo encore à trier`, other: `${n} photos encore à trier` }),
  opensOnNext: `S’ouvre sur la prochaine photo à trier`,
};
