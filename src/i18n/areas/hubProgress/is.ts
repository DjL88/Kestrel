import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  toReview: (n) => `Til yfirferðar: ${n}`,
  allDecided: `Allt ákveðið`,
  edited: (n) => `Breyttar: ${n}`,
  stillToReview: (n) => `Myndir enn til yfirferðar: ${n}`,
  opensOnNext: `Opnast á næstu mynd til yfirferðar`,
};
