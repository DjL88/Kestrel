import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} mynd`, other: `${n} myndir` });

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  region: `Flokkun lokið`,
  title: `Hver mynd hefur ákvörðun.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Merktar: ${flagged} · Sett til hliðar: ${setAside}`,
  showFlagged: `Sýna merktu myndirnar mínar`,
  showFlaggedHint: `Sýnir aðeins merktu myndirnar þínar, þær sem InFlight raðar hæst fyrst. Ekkert annað breytist.`,
  close: `Loka þessum skilaboðum`,
};
