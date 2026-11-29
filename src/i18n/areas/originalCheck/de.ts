import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  checking: `Original wird geprüft`,
  changed: `Original geändert`,
  unchecked: `Noch nicht geprüft`,
  checkingHint: `Sie können es jetzt schon auswählen, beiseitelegen und bewerten. Export und Auto warten, bis die ganze Datei geprüft ist.`,
  changedHint: `Diese Datei ist nicht die hinzugefügte. Um sie zu bearbeiten, entfernen Sie dieses Foto und fügen Sie die Datei erneut hinzu.`,
  uncheckedHint: `Die ganze Datei wurde nicht geprüft. Export und Auto prüfen sie zuerst und lassen sie weg, wenn sie nicht lesbar ist.`,
  task: (n: number) => plural(n, { one: `1 Original wird geprüft`, other: `${n} Originale werden geprüft` }),
  group: `Originale werden geprüft`,
  stage: `Das ganze Original wird gelesen`,
  unreadable: (name: string) => `${name} konnte nicht gelesen werden und ist noch nicht geprüft. Es wird erst exportiert, wenn es geprüft ist.`,
  waitExport: (n: number) => plural(n, { one: `Zuerst wird 1 Original geprüft. Danach beginnt der Export.`, other: `Zuerst werden ${n} Originale geprüft. Danach beginnt der Export.` }),
  waitCull: (n: number) => plural(n, { one: `Zuerst wird 1 Original geprüft. Danach beginnt die automatische Auswahl.`, other: `Zuerst werden ${n} Originale geprüft. Danach beginnt die automatische Auswahl.` }),
  waitAuto: `Zuerst wird dieses Original geprüft. Danach startet Auto.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} und ${more} weitere` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 Foto wurde nicht exportiert, weil sein Original geändert wurde oder nicht geprüft werden konnte: ${names}.`, other: `${n} Fotos wurden nicht exportiert, weil ihre Originale geändert wurden oder nicht geprüft werden konnten: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Nichts wurde exportiert, weil das Original geändert wurde oder nicht geprüft werden konnte: ${names}.`, other: `Nichts wurde exportiert, weil die Originale geändert wurden oder nicht geprüft werden konnten: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 Foto bleibt zur Durchsicht, weil sein Original noch nicht geprüft ist.`, other: `${n} Fotos bleiben zur Durchsicht, weil ihre Originale noch nicht geprüft sind.` }),
  changedNotice: (name: string) => `${name} ist nicht die hinzugefügte Datei, darum hat Auto es nicht angesehen. Entfernen Sie es und fügen Sie die Datei erneut hinzu.`,
  reconnectChanged: (n: number) => plural(n, { one: `Das Original dieses Fotos wurde nach dem Hinzufügen geändert und kann nicht neu verbunden werden. Entfernen Sie es und fügen Sie die Datei erneut hinzu.`, other: `Die Originale von ${n} Fotos wurden nach dem Hinzufügen geändert und können nicht neu verbunden werden. Entfernen Sie sie und fügen Sie die Dateien erneut hinzu.` }),
};
