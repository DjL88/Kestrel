import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  button: `Klaar om te plaatsen`,
  hint: `Bewerkt deze foto, kadert elk aangevinkt formaat rond het onderwerp en slaat ze in één stap op.`,
  start: (n: number) => plural(n, { one: `${n} foto wordt klaargemaakt om te plaatsen.`, other: `${n} foto's worden klaargemaakt om te plaatsen.` }),
  saved: (n: number) => plural(n, { one: `${n} foto opgeslagen voor Instagram.`, other: `${n} foto's opgeslagen voor Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} formaat rond het onderwerp gekaderd.`, other: `${n} formaten rond het onderwerp gekaderd.` }),
  formatsCut: (names: string) => `Een deel van het onderwerp valt buiten ${names}, dus controleer daar het kader.`,
  formatsKept: (n: number) => plural(n, { one: `${n} behield het kader dat het al had.`, other: `${n} behielden het kader dat ze al hadden.` }),
  formatsMiddle: `Er is geen duidelijk onderwerp gevonden, dus elk aangevinkt formaat toont het midden van het beeld.`,
  portrait: `In 4:5 rond het onderwerp gekaderd.`,
  square: `Vierkant rond het onderwerp gekaderd.`,
  whole: `Het hele beeld blijft behouden, omdat een krapper kader het onderwerp zou afsnijden.`,
  noSubject: `Er is geen duidelijk onderwerp gevonden, dus het hele beeld blijft behouden.`,
  tooTall: `Het beeld is hoger dan Instagram toont, dus het midden wordt in 4:5 gekaderd.`,
  keptFrame: `Het Instagram-kader dat hij al had, blijft behouden.`,
  wide: `Het is breder dan Instagram toont, dus Instagram snijdt de zijkanten af.`,
  tall: `Het is hoger dan Instagram toont, dus Instagram snijdt de boven- en onderkant af.`,
  autoApplied: `Automatische bewerking toegepast.`,
  keptEdit: `De bewerking die deze foto al had, blijft behouden.`,
  choose: `Kies eerst een foto.`,
  running: `Klaar om te plaatsen is nog bezig. Wacht tot het klaar is.`,
  failed: (name: string) => `${name} kon niet worden klaargemaakt om te plaatsen. Er is geen bestand voor opgeslagen.`,
};
