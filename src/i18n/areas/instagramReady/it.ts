import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  button: `Pronta per Instagram`,
  hint: `Modifica questa foto, la inquadra e la salva per Instagram in un solo passaggio.`,
  start: (n: number) => plural(n, { one: `Preparazione di ${n} foto per Instagram.`, other: `Preparazione di ${n} foto per Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} foto salvata per Instagram.`, other: `${n} foto salvate per Instagram.` }),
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
  running: `Pronta per Instagram sta ancora lavorando. Attenda che finisca.`,
  failed: (name: string) => `Non è stato possibile preparare ${name} per Instagram. Non è stato salvato alcun file per questa foto.`,
};
