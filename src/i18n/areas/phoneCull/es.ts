import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  title: (name: string) => `Opciones para ${name}`,
  hint: `Mantenga pulsada una foto para apartarla o darle estrellas.`,
  stars: `Estrellas`,
  noStars: `Sin estrellas`,
  close: `Cerrar`,
};
