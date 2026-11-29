import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  checking: `Kontrollerer originalen`,
  changed: `Originalen er endret`,
  checkingHint: `Du kan allerede velge, legge til side og vurdere den. Eksport og Auto venter til hele filen er kontrollert.`,
  changedHint: `Denne filen er ikke den som ble lagt til. Koble til originalen på nytt før du redigerer eller eksporterer den.`,
  task: (n: number) => plural(n, { one: `Kontrollerer 1 original`, other: `Kontrollerer ${n} originaler` }),
  group: `Kontrollerer originaler`,
  stage: `Leser hele originalen`,
  unreadable: (name: string) => `${name} kunne ikke leses, så den er ikke kontrollert ennå. Eksporten venter på den.`,
  waitExport: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Deretter starter eksporten.`, other: `Først kontrolleres ${n} originaler. Deretter starter eksporten.` }),
  waitCull: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Deretter starter det automatiske utvalget.`, other: `Først kontrolleres ${n} originaler. Deretter starter det automatiske utvalget.` }),
  notExported: (names: string) => `Ikke eksportert, fordi originalen er endret eller ikke kunne kontrolleres: ${names}.`,
  changedNotice: (name: string) => `${name} er ikke filen som ble lagt til, så Auto så ikke på den. Koble til originalen på nytt.`,
};
