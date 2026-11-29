import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  title: (name: string) => `Roghanna do ${name}`,
  hint: `Coinnigh do mhéar ar ghrianghraf chun é a chur i leataobh nó réaltaí a thabhairt dó.`,
  stars: `Réaltaí`,
  noStars: `Gan réaltaí`,
  close: `Dún`,
};
