import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  checking: `Origineel wordt gecontroleerd`,
  changed: `Origineel gewijzigd`,
  unchecked: `Nog niet gecontroleerd`,
  checkingHint: `U kunt hem nu al kiezen, opzijleggen en waarderen. Exporteren en Auto wachten tot het hele bestand is gecontroleerd.`,
  changedHint: `Dit bestand is niet het bestand dat is toegevoegd. Verwijder deze foto en voeg het bestand opnieuw toe om ermee te werken.`,
  uncheckedHint: `Het hele bestand is niet gecontroleerd. Exporteren en Auto controleren het eerst, en laten het weg als het niet te lezen is.`,
  task: (n: number) => plural(n, { one: `1 origineel wordt gecontroleerd`, other: `${n} originelen worden gecontroleerd` }),
  group: `Originelen worden gecontroleerd`,
  stage: `Het hele origineel wordt gelezen`,
  unreadable: (name: string) => `${name} kon niet worden gelezen en is dus nog niet gecontroleerd. Het wordt pas geëxporteerd als het is gecontroleerd.`,
  waitExport: (n: number) => plural(n, { one: `Eerst wordt 1 origineel gecontroleerd. Daarna begint het exporteren.`, other: `Eerst worden ${n} originelen gecontroleerd. Daarna begint het exporteren.` }),
  waitCull: (n: number) => plural(n, { one: `Eerst wordt 1 origineel gecontroleerd. Daarna begint automatisch selecteren.`, other: `Eerst worden ${n} originelen gecontroleerd. Daarna begint automatisch selecteren.` }),
  waitAuto: `Eerst wordt dit origineel gecontroleerd. Daarna begint Auto.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} en nog ${more}` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 foto is niet geëxporteerd, omdat het origineel is gewijzigd of niet kon worden gecontroleerd: ${names}.`, other: `${n} foto's zijn niet geëxporteerd, omdat de originelen zijn gewijzigd of niet konden worden gecontroleerd: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Er is niets geëxporteerd, omdat het origineel is gewijzigd of niet kon worden gecontroleerd: ${names}.`, other: `Er is niets geëxporteerd, omdat de originelen zijn gewijzigd of niet konden worden gecontroleerd: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 foto blijft over om te bekijken, omdat het origineel nog niet is gecontroleerd.`, other: `${n} foto's blijven over om te bekijken, omdat de originelen nog niet zijn gecontroleerd.` }),
  changedNotice: (name: string) => `${name} is niet het bestand dat is toegevoegd, dus Auto heeft er niet naar gekeken. Verwijder het en voeg het bestand opnieuw toe.`,
  reconnectChanged: (n: number) => plural(n, { one: `Het origineel van deze foto is gewijzigd nadat hij werd toegevoegd, dus hij kan niet opnieuw worden gekoppeld. Verwijder hem en voeg het bestand opnieuw toe.`, other: `De originelen van ${n} foto's zijn gewijzigd nadat ze werden toegevoegd, dus ze kunnen niet opnieuw worden gekoppeld. Verwijder ze en voeg de bestanden opnieuw toe.` }),
};
