import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, {
  one: `${n} grianghraf`, two: `${n} ghrianghraf`, few: `${n} ghrianghraf`, many: `${n} ngrianghraf`, other: `${n} grianghraf`,
});

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  region: `Roghnú críochnaithe`,
  title: `Tá cinneadh ag gach grianghraf.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Marcáilte: ${flagged} · Curtha i leataobh: ${setAside}`,
  showFlagged: `Taispeáin mo ghrianghraif mharcáilte`,
  showFlaggedHint: `Glanann sé scagairí eile agus taispeánann do ghrianghraif mharcáilte: na cinn is fearr ar dtús má rangaigh InFlight iad, nó an rátáil is airde.`,
  close: `Dún an teachtaireacht seo`,
};
