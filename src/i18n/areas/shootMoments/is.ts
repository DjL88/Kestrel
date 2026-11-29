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
  showFlaggedHint: `Hreinsar aðrar síur og sýnir aðeins merktu myndirnar þínar: bestu fyrst þar sem InFlight hefur raðað þeim, annars hæst metnu fyrst.`,
  close: `Loka þessum skilaboðum`,
};
