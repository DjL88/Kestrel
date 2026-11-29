import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  checking: `Alkuperäistä tarkistetaan`,
  changed: `Alkuperäinen muuttunut`,
  unchecked: `Ei vielä tarkistettu`,
  checkingHint: `Voit jo valita, siirtää sivuun ja arvioida sen. Vienti ja Auto odottavat, kunnes koko tiedosto on tarkistettu.`,
  changedHint: `Tämä tiedosto ei ole se, joka lisättiin. Poista kuva ja lisää tiedosto uudelleen, jotta voit käsitellä sitä.`,
  uncheckedHint: `Koko tiedostoa ei ole tarkistettu. Vienti ja Auto tarkistavat sen ensin ja jättävät sen pois, jos sitä ei voi lukea.`,
  task: (n: number) => plural(n, { one: `Tarkistetaan 1 alkuperäinen`, other: `Tarkistetaan ${n} alkuperäistä` }),
  group: `Alkuperäisiä tarkistetaan`,
  stage: `Luetaan koko alkuperäinen`,
  unreadable: (name: string) => `Tiedostoa ${name} ei voitu lukea, joten sitä ei ole vielä tarkistettu. Sitä ei viedä ennen kuin se on tarkistettu.`,
  waitExport: (n: number) => plural(n, { one: `Ensin tarkistetaan 1 alkuperäinen. Sitten vienti alkaa.`, other: `Ensin tarkistetaan ${n} alkuperäistä. Sitten vienti alkaa.` }),
  waitCull: (n: number) => plural(n, { one: `Ensin tarkistetaan 1 alkuperäinen. Sitten automaattinen valinta alkaa.`, other: `Ensin tarkistetaan ${n} alkuperäistä. Sitten automaattinen valinta alkaa.` }),
  waitAuto: `Tämä alkuperäinen tarkistetaan ensin. Sen jälkeen Auto alkaa.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} ja ${more} muuta` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 kuvaa ei viety, koska sen alkuperäinen muuttui tai sitä ei voitu tarkistaa: ${names}.`, other: `${n} kuvaa ei viety, koska niiden alkuperäiset muuttuivat tai niitä ei voitu tarkistaa: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Mitään ei viety, koska alkuperäinen muuttui tai sitä ei voitu tarkistaa: ${names}.`, other: `Mitään ei viety, koska alkuperäiset muuttuivat tai niitä ei voitu tarkistaa: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 kuva jätettiin tarkasteltavaksi, koska sen alkuperäistä ei ole vielä tarkistettu.`, other: `${n} kuvaa jätettiin tarkasteltavaksi, koska niiden alkuperäisiä ei ole vielä tarkistettu.` }),
  changedNotice: (name: string) => `${name} ei ole lisätty tiedosto, joten Auto ei katsonut sitä. Poista se ja lisää tiedosto uudelleen.`,
  reconnectChanged: (n: number) => plural(n, { one: `Tämän kuvan alkuperäinen muuttui lisäämisen jälkeen, joten sitä ei voi yhdistää uudelleen. Poista se ja lisää tiedosto uudelleen.`, other: `${n} kuvan alkuperäiset muuttuivat lisäämisen jälkeen, joten niitä ei voi yhdistää uudelleen. Poista ne ja lisää tiedostot uudelleen.` }),
};
