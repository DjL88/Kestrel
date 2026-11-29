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
  showFlaggedHint: `Toont alleen uw gemarkeerde foto’s, de door InFlight best gerangschikte eerst. Verder verandert er niets.`,
  close: `Deze melding sluiten`,
};
