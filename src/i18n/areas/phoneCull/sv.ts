import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  title: (name: string) => `Alternativ för ${name}`,
  hint: `Håll ned ett foto för att lägga det åt sidan eller ge det stjärnor.`,
  stars: `Stjärnor`,
  noStars: `Inga stjärnor`,
  close: `Stäng`,
};
