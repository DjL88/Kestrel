import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} kuva`, other: `${n} kuvaa` });

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  region: `Karsinta valmis`,
  title: `Jokaisella kuvalla on päätös.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Merkityt: ${flagged} · Sivuun jätetyt: ${setAside}`,
  showFlagged: `Näytä merkityt kuvani`,
  showFlaggedHint: `Poistaa muut suodattimet ja näyttää vain merkityt kuvasi: parhaat ensin, jos InFlight on arvioinut ne, muuten korkeimmat tähdet ensin.`,
  close: `Sulje tämä ilmoitus`,
};
