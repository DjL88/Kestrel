import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  button: `Pronta da pubblicare`,
  hint: `Modifica questa foto, inquadra ogni formato selezionato attorno al soggetto e li salva in un solo passaggio.`,
  start: (n: number) => plural(n, { one: `Preparazione di ${n} foto da pubblicare.`, other: `Preparazione di ${n} foto da pubblicare.` }),
  saved: (n: number) => plural(n, { one: `${n} foto salvata per Instagram.`, other: `${n} foto salvate per Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} formato inquadrato attorno al soggetto.`, other: `${n} formati inquadrati attorno al soggetto.` }),
  formatsCut: (names: string) => `Parte del soggetto è fuori da ${names}, quindi controlli lì l'inquadratura.`,
  formatsKept: (n: number) => plural(n, { one: `${n} ha mantenuto l'inquadratura che aveva già.`, other: `${n} hanno mantenuto l'inquadratura che avevano già.` }),
  formatsMiddle: `Non è stato trovato un soggetto chiaro, quindi ogni formato selezionato mostra il centro dell'immagine.`,
  portrait: `Inquadrata in 4:5 attorno al soggetto.`,
  square: `Inquadrata in quadrato attorno al soggetto.`,
  whole: `L'immagine intera viene mantenuta, perché un'inquadratura più stretta taglierebbe il soggetto.`,
  noSubject: `Non è stato trovato un soggetto chiaro, quindi l'immagine intera viene mantenuta.`,
  tooTall: `L'immagine è più alta di quanto mostra Instagram, quindi il centro viene inquadrato in 4:5.`,
  keptFrame: `L'inquadratura per Instagram che aveva già viene mantenuta.`,
  wide: `È più larga di quanto mostra Instagram, quindi Instagram taglierà i lati.`,
  tall: `È più alta di quanto mostra Instagram, quindi Instagram taglierà la parte superiore e quella inferiore.`,
  autoApplied: `Modifica automatica applicata.`,
  keptEdit: `La modifica che questa foto aveva già viene mantenuta.`,
  choose: `Scelga prima una foto.`,
  running: `Pronta da pubblicare sta ancora lavorando. Attenda che finisca.`,
  failed: (name: string) => `Non è stato possibile preparare ${name} per la pubblicazione. Non è stato salvato alcun file per questa foto.`,
};
