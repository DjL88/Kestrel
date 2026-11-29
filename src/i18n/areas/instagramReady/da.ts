import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  button: `Klar til Instagram`,
  hint: `Redigerer dette foto, beskærer det og gemmer det til Instagram i ét trin.`,
  start: (n: number) => plural(n, { one: `Gør ${n} foto klar til Instagram.`, other: `Gør ${n} fotos klar til Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} foto gemt til Instagram.`, other: `${n} fotos gemt til Instagram.` }),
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
  running: `Klar til Instagram arbejder stadig. Vent, til det er færdigt.`,
  failed: (name: string) => `${name} kunne ikke gøres klar til Instagram. Der blev ikke gemt nogen fil for det.`,
};
