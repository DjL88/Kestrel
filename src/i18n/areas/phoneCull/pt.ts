import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Portuguese (European). DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  title: (name: string) => `Opções para ${name}`,
  hint: `Mantenha premida uma fotografia para a pôr de parte ou lhe dar estrelas.`,
  stars: `Estrelas`,
  noStars: `Sem estrelas`,
  close: `Fechar`,
};
