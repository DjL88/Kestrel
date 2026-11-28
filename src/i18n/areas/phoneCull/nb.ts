import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  title: (name: string) => `Valg for ${name}`,
  hint: `Hold inne på et bilde for å legge det til side eller gi det stjerner.`,
  stars: `Stjerner`,
  noStars: `Ingen stjerner`,
  close: `Lukk`,
};
