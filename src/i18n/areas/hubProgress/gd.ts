import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  toReview: (n) => `Ri sgrùdadh: ${n}`,
  allDecided: `Na h-uile rud air a cho-dhùnadh`,
  edited: (n) => `Deasaichte: ${n}`,
  stillToReview: (n) => `Dealbhan ri sgrùdadh fhathast: ${n}`,
  opensOnNext: `Fosglaidh e air an ath dhealbh ri sgrùdadh`,
};
