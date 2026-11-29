import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  heading: `Importtijden`,
  hint: `Hoe lang elke stap van de laatste import op dit apparaat duurde, om in een verslag te plakken. Foto's en bestandsnamen worden niet meegenomen.`,
  none: `Er is niets geïmporteerd sinds de app werd geopend.`,
  running: (n: number) => plural(n, { one: `Een import van ${n} foto loopt nog. Als u nu kopieert, krijgt u de tijden tot nu toe.`, other: `Een import van ${n} foto's loopt nog. Als u nu kopieert, krijgt u de tijden tot nu toe.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Laatste import: ${n} foto toegevoegd in ${seconds} seconden.`, other: `Laatste import: ${n} foto's toegevoegd in ${seconds} seconden.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Laatste import is gestopt: ${n} foto toegevoegd in ${seconds} seconden.`, other: `Laatste import is gestopt: ${n} foto's toegevoegd in ${seconds} seconden.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Laatste import had problemen: ${n} foto toegevoegd in ${seconds} seconden. Sommige foto's konden niet worden toegevoegd.`, other: `Laatste import had problemen: ${n} foto's toegevoegd in ${seconds} seconden. Sommige foto's konden niet worden toegevoegd.` }),
  copy: `Importtijden kopiëren`,
  copied: `Importtijden gekopieerd.`,
  copyFailed: `Kopiëren is niet gelukt. Selecteer de tijden hieronder en kopieer ze.`,
};
