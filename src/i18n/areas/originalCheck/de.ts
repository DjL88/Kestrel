import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  checking: `Original wird geprüft`,
  changed: `Original geändert`,
  checkingHint: `Sie können es jetzt schon auswählen, beiseitelegen und bewerten. Export und Auto warten, bis die ganze Datei geprüft ist.`,
  changedHint: `Diese Datei ist nicht die hinzugefügte. Verbinden Sie das Original neu, bevor Sie es bearbeiten oder exportieren.`,
  task: (n: number) => plural(n, { one: `1 Original wird geprüft`, other: `${n} Originale werden geprüft` }),
  group: `Originale werden geprüft`,
  stage: `Das ganze Original wird gelesen`,
  unreadable: (name: string) => `${name} konnte nicht gelesen werden und ist noch nicht geprüft. Der Export wartet darauf.`,
  waitExport: (n: number) => plural(n, { one: `Zuerst wird 1 Original geprüft. Danach beginnt der Export.`, other: `Zuerst werden ${n} Originale geprüft. Danach beginnt der Export.` }),
  waitCull: (n: number) => plural(n, { one: `Zuerst wird 1 Original geprüft. Danach beginnt die automatische Auswahl.`, other: `Zuerst werden ${n} Originale geprüft. Danach beginnt die automatische Auswahl.` }),
  notExported: (names: string) => `Nicht exportiert, weil das Original geändert wurde oder nicht geprüft werden konnte: ${names}.`,
  changedNotice: (name: string) => `${name} ist nicht die hinzugefügte Datei, darum hat Auto es nicht angesehen. Verbinden Sie das Original neu.`,
};
