import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  title: (name: string) => `Opzioni per ${name}`,
  hint: `Tenga premuta una foto per metterla da parte o darle delle stelle.`,
  stars: `Stelle`,
  noStars: `Nessuna stella`,
  close: `Chiudi`,
};
