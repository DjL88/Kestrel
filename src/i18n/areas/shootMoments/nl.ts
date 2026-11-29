import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} foto`, other: `${n} foto’s` });

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  region: `Selecteren klaar`,
  title: `Elke foto heeft een beslissing.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Gemarkeerd: ${flagged} · Opzijgezet: ${setAside}`,
  showFlagged: `Mijn gemarkeerde foto’s tonen`,
  showFlaggedHint: `Wist de andere filters en toont alleen uw gemarkeerde foto’s: de beste eerst waar InFlight ze heeft gerangschikt, anders de hoogst beoordeelde eerst.`,
  close: `Deze melding sluiten`,
};
