import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  checking: `Kontrollerar originalet`,
  changed: `Originalet har ändrats`,
  checkingHint: `Du kan redan välja, lägga undan och betygsätta den. Export och Auto väntar tills hela filen är kontrollerad.`,
  changedHint: `Den här filen är inte den som lades till. Anslut originalet igen innan du redigerar eller exporterar den.`,
  task: (n: number) => plural(n, { one: `Kontrollerar 1 original`, other: `Kontrollerar ${n} original` }),
  group: `Kontrollerar original`,
  stage: `Läser hela originalet`,
  unreadable: (name: string) => `${name} kunde inte läsas, så den är inte kontrollerad än. Exporten väntar på den.`,
  waitExport: (n: number) => plural(n, { one: `Först kontrolleras 1 original. Sedan börjar exporten.`, other: `Först kontrolleras ${n} original. Sedan börjar exporten.` }),
  waitCull: (n: number) => plural(n, { one: `Först kontrolleras 1 original. Sedan börjar det automatiska urvalet.`, other: `Först kontrolleras ${n} original. Sedan börjar det automatiska urvalet.` }),
  notExported: (names: string) => `Inte exporterade, eftersom originalet ändrats eller inte kunde kontrolleras: ${names}.`,
  changedNotice: (name: string) => `${name} är inte filen som lades till, så Auto tittade inte på den. Anslut originalet igen.`,
};
