import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  toReview: (n) => `Le hathbhreithniú: ${n}`,
  allDecided: `Gach rud cinnte`,
  edited: (n) => `Curtha in eagar: ${n}`,
  stillToReview: (n) => `Grianghraif le hathbhreithniú fós: ${n}`,
  opensOnNext: `Osclaíonn sé ar an gcéad ghrianghraf eile le hathbhreithniú`,
};
