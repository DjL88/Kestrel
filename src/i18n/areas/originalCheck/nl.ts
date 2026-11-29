import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  checking: `Origineel wordt gecontroleerd`,
  changed: `Origineel gewijzigd`,
  checkingHint: `U kunt hem nu al kiezen, opzijleggen en waarderen. Exporteren en Auto wachten tot het hele bestand is gecontroleerd.`,
  changedHint: `Dit bestand is niet het bestand dat is toegevoegd. Koppel het origineel opnieuw voordat u het bewerkt of exporteert.`,
  task: (n: number) => plural(n, { one: `1 origineel wordt gecontroleerd`, other: `${n} originelen worden gecontroleerd` }),
  group: `Originelen worden gecontroleerd`,
  stage: `Het hele origineel wordt gelezen`,
  unreadable: (name: string) => `${name} kon niet worden gelezen en is dus nog niet gecontroleerd. Het exporteren wacht erop.`,
  waitExport: (n: number) => plural(n, { one: `Eerst wordt 1 origineel gecontroleerd. Daarna begint het exporteren.`, other: `Eerst worden ${n} originelen gecontroleerd. Daarna begint het exporteren.` }),
  waitCull: (n: number) => plural(n, { one: `Eerst wordt 1 origineel gecontroleerd. Daarna begint automatisch selecteren.`, other: `Eerst worden ${n} originelen gecontroleerd. Daarna begint automatisch selecteren.` }),
  notExported: (names: string) => `Niet geëxporteerd, omdat het origineel is gewijzigd of niet kon worden gecontroleerd: ${names}.`,
  changedNotice: (name: string) => `${name} is niet het bestand dat is toegevoegd, dus Auto heeft er niet naar gekeken. Koppel het origineel opnieuw.`,
};
