import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  checking: `Kontrollerer originalen`,
  changed: `Originalen er endret`,
  unchecked: `Ikke kontrollert ennå`,
  checkingHint: `Du kan allerede velge, legge til side og vurdere den. Eksport og Auto venter til hele filen er kontrollert.`,
  changedHint: `Denne filen er ikke den som ble lagt til. Fjern bildet og legg til filen på nytt for å arbeide med det.`,
  uncheckedHint: `Hele filen er ikke kontrollert. Eksport og Auto kontrollerer den først og utelater den hvis den ikke kan leses.`,
  task: (n: number) => plural(n, { one: `Kontrollerer 1 original`, other: `Kontrollerer ${n} originaler` }),
  group: `Kontrollerer originaler`,
  stage: `Leser hele originalen`,
  unreadable: (name: string) => `${name} kunne ikke leses, så den er ikke kontrollert ennå. Den eksporteres ikke før den er kontrollert.`,
  waitExport: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Deretter starter eksporten.`, other: `Først kontrolleres ${n} originaler. Deretter starter eksporten.` }),
  waitCull: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Deretter starter det automatiske utvalget.`, other: `Først kontrolleres ${n} originaler. Deretter starter det automatiske utvalget.` }),
  waitAuto: `Denne originalen kontrolleres først. Deretter starter Auto.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} og ${more} til` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 bilde ble ikke eksportert, fordi originalen er endret eller ikke kunne kontrolleres: ${names}.`, other: `${n} bilder ble ikke eksportert, fordi originalene er endret eller ikke kunne kontrolleres: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Ingenting ble eksportert, fordi originalen er endret eller ikke kunne kontrolleres: ${names}.`, other: `Ingenting ble eksportert, fordi originalene er endret eller ikke kunne kontrolleres: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 bilde ble latt stå til gjennomgang, fordi originalen ikke er kontrollert ennå.`, other: `${n} bilder ble latt stå til gjennomgang, fordi originalene ikke er kontrollert ennå.` }),
  changedNotice: (name: string) => `${name} er ikke filen som ble lagt til, så Auto så ikke på den. Fjern den og legg til filen på nytt.`,
  reconnectChanged: (n: number) => plural(n, { one: `Originalen til dette bildet ble endret etter at det ble lagt til, så det kan ikke kobles til på nytt. Fjern det og legg til filen på nytt.`, other: `Originalene til ${n} bilder ble endret etter at de ble lagt til, så de kan ikke kobles til på nytt. Fjern dem og legg til filene på nytt.` }),
};
