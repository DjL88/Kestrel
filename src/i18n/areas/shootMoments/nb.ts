import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} bilde`, other: `${n} bilder` });

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  region: `Utvelgelsen ferdig`,
  title: `Hvert bilde har en avgjørelse.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Merket: ${flagged} · Lagt til side: ${setAside}`,
  showFlagged: `Vis mine merkede bilder`,
  showFlaggedHint: `Viser bare de merkede bildene dine, de InFlight har rangert best først. Ingenting annet endres.`,
  close: `Lukk denne meldingen`,
};
