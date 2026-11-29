import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} foto`, other: `${n} foto` });

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  region: `Selezione finita`,
  title: `Ogni foto ha una decisione.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Contrassegnate: ${flagged} · Messe da parte: ${setAside}`,
  showFlagged: `Mostra le mie foto contrassegnate`,
  showFlaggedHint: `Toglie gli altri filtri e mostra solo le sue foto contrassegnate: prima le migliori dove InFlight le ha classificate, altrimenti quelle con più stelle.`,
  close: `Chiudi questo avviso`,
};
