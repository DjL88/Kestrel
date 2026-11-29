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
  showFlaggedHint: `Fjerner de andre filtrene og viser bare de merkede bildene dine: best først der InFlight har rangert dem, ellers høyest vurdert først.`,
  close: `Lukk denne meldingen`,
};
