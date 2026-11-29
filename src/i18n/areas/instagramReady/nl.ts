import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  button: `Klaar voor Instagram`,
  hint: `Bewerkt deze foto, kadert hem en slaat hem in één stap op voor Instagram.`,
  start: (n: number) => plural(n, { one: `${n} foto wordt klaargemaakt voor Instagram.`, other: `${n} foto's worden klaargemaakt voor Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} foto opgeslagen voor Instagram.`, other: `${n} foto's opgeslagen voor Instagram.` }),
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
  running: `Klaar voor Instagram is nog bezig. Wacht tot het klaar is.`,
  failed: (name: string) => `${name} kon niet worden klaargemaakt voor Instagram. Er is geen bestand voor opgeslagen.`,
};
