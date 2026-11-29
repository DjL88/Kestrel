import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} foto`, other: `${n} fotos` });

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  region: `Selección terminada`,
  title: `Cada foto tiene una decisión.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Marcadas: ${flagged} · Apartadas: ${setAside}`,
  showFlagged: `Ver mis fotos marcadas`,
  showFlaggedHint: `Quita los demás filtros y muestra solo sus fotos marcadas: primero las mejores donde InFlight las ha clasificado; si no, las de mayor valoración.`,
  close: `Cerrar este aviso`,
};
