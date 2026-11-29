import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  title: (name: string) => `Valkostir fyrir ${name}`,
  hint: `Haltu fingri á mynd til að leggja hana til hliðar eða gefa henni stjörnur.`,
  stars: `Stjörnur`,
  noStars: `Engar stjörnur`,
  close: `Loka`,
};
