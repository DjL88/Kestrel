import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  button: `Klar til publisering`,
  hint: `Redigerer dette bildet, beskjærer hvert avkrysset format rundt motivet og lagrer dem i ett trinn.`,
  start: (n: number) => plural(n, { one: `Gjør ${n} bilde klart til publisering.`, other: `Gjør ${n} bilder klare til publisering.` }),
  saved: (n: number) => plural(n, { one: `${n} bilde lagret for Instagram.`, other: `${n} bilder lagret for Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} format beskåret rundt motivet.`, other: `${n} formater beskåret rundt motivet.` }),
  formatsCut: (names: string) => `En del av motivet ligger utenfor ${names}, så sjekk beskjæringen der.`,
  formatsKept: (n: number) => plural(n, { one: `${n} beholdt beskjæringen det allerede hadde.`, other: `${n} beholdt beskjæringen de allerede hadde.` }),
  formatsMiddle: `Det ble ikke funnet noe tydelig motiv, så hvert avkrysset format viser midten av bildet.`,
  portrait: `Beskåret til 4:5 rundt motivet.`,
  square: `Beskåret kvadratisk rundt motivet.`,
  whole: `Hele bildet beholdes, fordi en strammere beskjæring ville kuttet i motivet.`,
  noSubject: `Det ble ikke funnet noe tydelig motiv, så hele bildet beholdes.`,
  tooTall: `Bildet er høyere enn Instagram viser, så midten beskjæres til 4:5.`,
  keptFrame: `Instagram-beskjæringen det allerede hadde, beholdes.`,
  wide: `Det er bredere enn Instagram viser, så Instagram kutter sidene.`,
  tall: `Det er høyere enn Instagram viser, så Instagram kutter toppen og bunnen.`,
  autoApplied: `Automatisk redigering brukt.`,
  keptEdit: `Redigeringen bildet allerede hadde, beholdes.`,
  choose: `Velg et bilde først.`,
  running: `Klar til publisering arbeider fortsatt. Vent til det er ferdig.`,
  failed: (name: string) => `${name} kunne ikke gjøres klart til publisering. Ingen fil ble lagret for det.`,
};
