import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} fotografia`, other: `${n} fotografias` });

/** Portuguese (Portugal). DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  region: `Seleção concluída`,
  title: `Cada fotografia tem uma decisão.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Marcadas: ${flagged} · Postas de parte: ${setAside}`,
  showFlagged: `Ver as minhas fotografias marcadas`,
  showFlaggedHint: `Limpa os outros filtros e mostra só as suas fotografias marcadas: primeiro as melhores onde o InFlight as classificou; senão, as mais bem avaliadas.`,
  close: `Fechar este aviso`,
};
