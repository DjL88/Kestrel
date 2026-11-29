import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  checking: `Kontrollerar originalet`,
  changed: `Originalet har ändrats`,
  unchecked: `Inte kontrollerad än`,
  checkingHint: `Du kan redan välja, lägga undan och betygsätta den. Export och Auto väntar tills hela filen är kontrollerad.`,
  changedHint: `Den här filen är inte den som lades till. Ta bort bilden och lägg till filen igen för att arbeta med den.`,
  uncheckedHint: `Hela filen har inte kontrollerats. Export och Auto kontrollerar den först och utelämnar den om den inte kan läsas.`,
  task: (n: number) => plural(n, { one: `Kontrollerar 1 original`, other: `Kontrollerar ${n} original` }),
  group: `Kontrollerar original`,
  stage: `Läser hela originalet`,
  unreadable: (name: string) => `${name} kunde inte läsas, så den är inte kontrollerad än. Den exporteras inte förrän den är kontrollerad.`,
  waitExport: (n: number) => plural(n, { one: `Först kontrolleras 1 original. Sedan börjar exporten.`, other: `Först kontrolleras ${n} original. Sedan börjar exporten.` }),
  waitCull: (n: number) => plural(n, { one: `Först kontrolleras 1 original. Sedan börjar det automatiska urvalet.`, other: `Först kontrolleras ${n} original. Sedan börjar det automatiska urvalet.` }),
  waitAuto: `Originalet kontrolleras först. Sedan startar Auto.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} och ${more} till` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 bild exporterades inte, eftersom originalet ändrats eller inte kunde kontrolleras: ${names}.`, other: `${n} bilder exporterades inte, eftersom originalen ändrats eller inte kunde kontrolleras: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Inget exporterades, eftersom originalet ändrats eller inte kunde kontrolleras: ${names}.`, other: `Inget exporterades, eftersom originalen ändrats eller inte kunde kontrolleras: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 bild lämnades för granskning, eftersom originalet inte är kontrollerat än.`, other: `${n} bilder lämnades för granskning, eftersom originalen inte är kontrollerade än.` }),
  changedNotice: (name: string) => `${name} är inte filen som lades till, så Auto tittade inte på den. Ta bort den och lägg till filen igen.`,
  reconnectChanged: (n: number) => plural(n, { one: `Originalet till den här bilden ändrades efter att den lades till, så den kan inte anslutas igen. Ta bort den och lägg till filen igen.`, other: `Originalen till ${n} bilder ändrades efter att de lades till, så de kan inte anslutas igen. Ta bort dem och lägg till filerna igen.` }),
};
