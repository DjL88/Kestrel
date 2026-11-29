import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  checking: `Controllo dell'originale`,
  changed: `Originale cambiato`,
  unchecked: `Non ancora controllato`,
  checkingHint: `Può già sceglierla, metterla da parte e valutarla. L'esportazione e Auto aspettano il controllo del file intero.`,
  changedHint: `Questo file non è quello aggiunto. Per lavorarci, rimuova questa foto e aggiunga di nuovo il file.`,
  uncheckedHint: `Il file intero non è stato controllato. L'esportazione e Auto lo controllano prima, e lo escludono se non si può leggere.`,
  task: (n: number) => plural(n, { one: `Controllo di 1 originale`, other: `Controllo di ${n} originali` }),
  group: `Controllo degli originali`,
  stage: `Lettura dell'originale intero`,
  unreadable: (name: string) => `Non è stato possibile leggere ${name}, quindi non è ancora controllato. Non viene esportato finché non è controllato.`,
  waitExport: (n: number) => plural(n, { one: `Prima si controlla 1 originale. Poi inizia l'esportazione.`, other: `Prima si controllano ${n} originali. Poi inizia l'esportazione.` }),
  waitCull: (n: number) => plural(n, { one: `Prima si controlla 1 originale. Poi inizia la selezione automatica.`, other: `Prima si controllano ${n} originali. Poi inizia la selezione automatica.` }),
  waitAuto: `Prima viene controllato questo originale. Poi parte Auto.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} e altre ${more}` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 foto non è stata esportata, perché il suo originale è cambiato o non è stato possibile controllarlo: ${names}.`, other: `${n} foto non sono state esportate, perché i loro originali sono cambiati o non è stato possibile controllarli: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Non è stato esportato nulla, perché l'originale è cambiato o non è stato possibile controllarlo: ${names}.`, other: `Non è stato esportato nulla, perché gli originali sono cambiati o non è stato possibile controllarli: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 foto resta da rivedere, perché il suo originale non è ancora controllato.`, other: `${n} foto restano da rivedere, perché i loro originali non sono ancora controllati.` }),
  changedNotice: (name: string) => `${name} non è il file aggiunto, quindi Auto non l'ha esaminato. Lo rimuova e aggiunga di nuovo il file.`,
  reconnectChanged: (n: number) => plural(n, { one: `L'originale di questa foto è cambiato dopo l'aggiunta, quindi non si può ricollegare. La rimuova e aggiunga di nuovo il file.`, other: `Gli originali di ${n} foto sono cambiati dopo l'aggiunta, quindi non si possono ricollegare. Le rimuova e aggiunga di nuovo i file.` }),
};
