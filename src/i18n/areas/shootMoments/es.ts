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
  showFlaggedHint: `Muestra solo sus fotos marcadas, primero las mejor valoradas por InFlight. No cambia nada más.`,
  close: `Cerrar este aviso`,
};
