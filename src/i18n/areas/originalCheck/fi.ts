import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  checking: `Alkuperäistä tarkistetaan`,
  changed: `Alkuperäinen muuttunut`,
  checkingHint: `Voit jo valita, siirtää sivuun ja arvioida sen. Vienti ja Auto odottavat, kunnes koko tiedosto on tarkistettu.`,
  changedHint: `Tämä tiedosto ei ole se, joka lisättiin. Yhdistä alkuperäinen uudelleen ennen muokkausta tai vientiä.`,
  task: (n: number) => plural(n, { one: `Tarkistetaan 1 alkuperäinen`, other: `Tarkistetaan ${n} alkuperäistä` }),
  group: `Alkuperäisiä tarkistetaan`,
  stage: `Luetaan koko alkuperäinen`,
  unreadable: (name: string) => `Tiedostoa ${name} ei voitu lukea, joten sitä ei ole vielä tarkistettu. Vienti odottaa sitä.`,
  waitExport: (n: number) => plural(n, { one: `Ensin tarkistetaan 1 alkuperäinen. Sitten vienti alkaa.`, other: `Ensin tarkistetaan ${n} alkuperäistä. Sitten vienti alkaa.` }),
  waitCull: (n: number) => plural(n, { one: `Ensin tarkistetaan 1 alkuperäinen. Sitten automaattinen valinta alkaa.`, other: `Ensin tarkistetaan ${n} alkuperäistä. Sitten automaattinen valinta alkaa.` }),
  notExported: (names: string) => `Ei viety, koska alkuperäinen muuttui tai sitä ei voitu tarkistaa: ${names}.`,
  changedNotice: (name: string) => `${name} ei ole lisätty tiedosto, joten Auto ei katsonut sitä. Yhdistä alkuperäinen uudelleen.`,
};
