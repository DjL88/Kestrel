import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} foto`, other: `${n} fotos` });

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  region: `Sortering færdig`,
  title: `Hvert foto har en beslutning.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Markerede: ${flagged} · Lagt til side: ${setAside}`,
  showFlagged: `Vis mine markerede fotos`,
  showFlaggedHint: `Viser kun dine markerede fotos, dem InFlight har rangeret bedst først. Intet andet ændres.`,
  close: `Luk denne besked`,
};
