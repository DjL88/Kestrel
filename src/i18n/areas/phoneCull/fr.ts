import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  title: (name: string) => `Options pour ${name}`,
  hint: `Maintenez une photo appuyée pour la mettre de côté ou lui donner des étoiles.`,
  stars: `Étoiles`,
  noStars: `Aucune étoile`,
  close: `Fermer`,
};
