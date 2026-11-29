import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  toReview: (n) => `Tarkistettavia: ${n}`,
  allDecided: `Kaikki päätetty`,
  edited: (n) => `Muokattuja: ${n}`,
  stillToReview: (n) => `Vielä tarkistettavia kuvia: ${n}`,
  opensOnNext: `Avautuu seuraavaan tarkistettavaan kuvaan`,
};
