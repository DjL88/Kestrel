import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  title: (name: string) => `Valinnat: ${name}`,
  hint: `Pidä kuvaa painettuna, niin voit siirtää sen sivuun tai antaa sille tähtiä.`,
  stars: `Tähdet`,
  noStars: `Ei tähtiä`,
  close: `Sulje`,
};
