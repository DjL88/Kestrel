import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  checking: `Controllo dell'originale`,
  changed: `Originale cambiato`,
  checkingHint: `Può già sceglierla, metterla da parte e valutarla. L'esportazione e Auto aspettano il controllo del file intero.`,
  changedHint: `Questo file non è quello aggiunto. Ricolleghi l'originale prima di modificarlo o esportarlo.`,
  task: (n: number) => plural(n, { one: `Controllo di 1 originale`, other: `Controllo di ${n} originali` }),
  group: `Controllo degli originali`,
  stage: `Lettura dell'originale intero`,
  unreadable: (name: string) => `Non è stato possibile leggere ${name}, quindi non è ancora controllato. L'esportazione lo aspetta.`,
  waitExport: (n: number) => plural(n, { one: `Prima si controlla 1 originale. Poi inizia l'esportazione.`, other: `Prima si controllano ${n} originali. Poi inizia l'esportazione.` }),
  waitCull: (n: number) => plural(n, { one: `Prima si controlla 1 originale. Poi inizia la selezione automatica.`, other: `Prima si controllano ${n} originali. Poi inizia la selezione automatica.` }),
  notExported: (names: string) => `Non esportate, perché l'originale è cambiato o non è stato possibile controllarlo: ${names}.`,
  changedNotice: (name: string) => `${name} non è il file aggiunto, quindi Auto non l'ha esaminato. Ricolleghi l'originale.`,
};
