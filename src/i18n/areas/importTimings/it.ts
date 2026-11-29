import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian (Lei). DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  heading: `Tempi di importazione`,
  hint: `Quanto è durato ogni passaggio dell'ultima importazione su questo dispositivo, da incollare in una segnalazione. Non sono incluse foto né nomi di file.`,
  none: `Non è stato importato nulla da quando l'app è stata aperta.`,
  running: (n: number) => plural(n, { one: `È ancora in corso un'importazione di ${n} foto. Copiando ora ottiene i tempi fin qui.`, other: `È ancora in corso un'importazione di ${n} foto. Copiando ora ottiene i tempi fin qui.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Ultima importazione: ${n} foto aggiunta in ${seconds} secondi.`, other: `Ultima importazione: ${n} foto aggiunte in ${seconds} secondi.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Ultima importazione interrotta: ${n} foto aggiunta in ${seconds} secondi.`, other: `Ultima importazione interrotta: ${n} foto aggiunte in ${seconds} secondi.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Ultima importazione con problemi: ${n} foto aggiunta in ${seconds} secondi. Alcune foto non sono state aggiunte.`, other: `Ultima importazione con problemi: ${n} foto aggiunte in ${seconds} secondi. Alcune foto non sono state aggiunte.` }),
  copy: `Copia i tempi di importazione`,
  copied: `Tempi di importazione copiati.`,
  copyFailed: `Impossibile copiare. Selezioni i tempi qui sotto e li copi.`,
};
