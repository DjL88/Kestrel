import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  button: `Klar til opslag`,
  hint: `Redigerer dette foto, beskærer hvert afkrydset format omkring motivet og gemmer dem i ét trin.`,
  start: (n: number) => plural(n, { one: `Gør ${n} foto klar til opslag.`, other: `Gør ${n} fotos klar til opslag.` }),
  saved: (n: number) => plural(n, { one: `${n} foto gemt til Instagram.`, other: `${n} fotos gemt til Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} format beskåret omkring motivet.`, other: `${n} formater beskåret omkring motivet.` }),
  formatsCut: (names: string) => `En del af motivet ligger uden for ${names}, så tjek beskæringen dér.`,
  formatsKept: (n: number) => plural(n, { one: `${n} beholdt den beskæring, det allerede havde.`, other: `${n} beholdt den beskæring, de allerede havde.` }),
  formatsMiddle: `Der blev ikke fundet et tydeligt motiv, så hvert afkrydset format viser midten af billedet.`,
  portrait: `Beskåret til 4:5 omkring motivet.`,
  square: `Beskåret kvadratisk omkring motivet.`,
  whole: `Hele billedet beholdes, fordi en strammere beskæring ville skære i motivet.`,
  noSubject: `Der blev ikke fundet et tydeligt motiv, så hele billedet beholdes.`,
  tooTall: `Billedet er højere, end Instagram viser, så midten beskæres til 4:5.`,
  keptFrame: `Den Instagram-beskæring, det allerede havde, beholdes.`,
  wide: `Det er bredere, end Instagram viser, så Instagram skærer siderne af.`,
  tall: `Det er højere, end Instagram viser, så Instagram skærer top og bund af.`,
  autoApplied: `Automatisk redigering anvendt.`,
  keptEdit: `Den redigering, dette foto allerede havde, beholdes.`,
  choose: `Vælg først et foto.`,
  running: `Klar til opslag arbejder stadig. Vent, til det er færdigt.`,
  failed: (name: string) => `${name} kunne ikke gøres klar til opslag. Der blev ikke gemt nogen fil for det.`,
};
