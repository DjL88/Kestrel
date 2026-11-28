import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  title: (name: string) => `Opties voor ${name}`,
  hint: `Houd een foto ingedrukt om hem opzij te leggen of sterren te geven.`,
  stars: `Sterren`,
  noStars: `Geen sterren`,
  close: `Sluiten`,
};
