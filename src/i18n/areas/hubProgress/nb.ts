import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  toReview: (n) => `${n} til gjennomgang`,
  allDecided: `Alt er bestemt`,
  edited: (n) => `${n} redigert`,
  stillToReview: (n) => plural(n, { one: `${n} bilde gjenstår å gå gjennom`, other: `${n} bilder gjenstår å gå gjennom` }),
  opensOnNext: `Åpner på neste bilde som skal gjennomgås`,
};
