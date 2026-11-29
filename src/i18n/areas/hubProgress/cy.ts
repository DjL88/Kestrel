import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  toReview: (n) => `I’w hadolygu: ${n}`,
  allDecided: `Y cyfan wedi’i benderfynu`,
  edited: (n) => `Wedi’u golygu: ${n}`,
  stillToReview: (n) => `Lluniau i’w hadolygu o hyd: ${n}`,
  opensOnNext: `Yn agor ar y llun nesaf i’w adolygu`,
};
