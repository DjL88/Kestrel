import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  button: `Klar for Instagram`,
  hint: `Redigerer dette bildet, beskjærer det og lagrer det for Instagram i ett trinn.`,
  start: (n: number) => plural(n, { one: `Gjør ${n} bilde klart for Instagram.`, other: `Gjør ${n} bilder klare for Instagram.` }),
  portrait: `Beskåret til 4:5 rundt motivet.`,
  square: `Beskåret kvadratisk rundt motivet.`,
  whole: `Hele bildet beholdes, fordi en strammere beskjæring ville kuttet i motivet.`,
  noSubject: `Det ble ikke funnet noe tydelig motiv, så hele bildet beholdes.`,
  tooTall: `Bildet er høyere enn Instagram viser, så midten beskjæres til 4:5.`,
  ownFrame: `Din egen Instagram-beskjæring beholdes.`,
  wide: `Det er bredere enn Instagram viser, så Instagram kutter sidene.`,
  autoApplied: `Automatisk redigering brukt.`,
  ownEdit: `Din egen redigering beholdes.`,
  choose: `Velg et bilde først.`,
  running: `Klar for Instagram arbeider fortsatt. Vent til det er ferdig.`,
  failed: (name: string) => `${name} kunne ikke gjøres klart for Instagram. Ingenting ble endret.`,
};
