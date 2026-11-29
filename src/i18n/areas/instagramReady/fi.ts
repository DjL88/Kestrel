import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  button: `Valmis julkaistavaksi`,
  hint: `Muokkaa tämän kuvan, rajaa jokaisen valitun muodon kohteen ympäriltä ja tallentaa ne yhdellä kertaa.`,
  start: (n: number) => plural(n, { one: `Valmistellaan ${n} kuva julkaistavaksi.`, other: `Valmistellaan ${n} kuvaa julkaistavaksi.` }),
  saved: (n: number) => plural(n, { one: `${n} kuva tallennettu Instagramia varten.`, other: `${n} kuvaa tallennettu Instagramia varten.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} muoto rajattu kohteen ympäriltä.`, other: `${n} muotoa rajattu kohteen ympäriltä.` }),
  formatsCut: (names: string) => `Osa kohteesta jää muodon ${names} ulkopuolelle, joten tarkista sen rajaus.`,
  formatsKept: (n: number) => plural(n, { one: `${n} säilytti aiemman rajauksensa.`, other: `${n} säilyttivät aiemman rajauksensa.` }),
  formatsMiddle: `Selvää kohdetta ei löytynyt, joten jokainen valittu muoto näyttää kuvan keskikohdan.`,
  portrait: `Rajattu kohteen ympäriltä suhteeseen 4:5.`,
  square: `Rajattu kohteen ympäriltä neliöksi.`,
  whole: `Koko kuva säilytetään, koska tiukempi rajaus leikkaisi kohdetta.`,
  noSubject: `Selvää kohdetta ei löytynyt, joten koko kuva säilytetään.`,
  tooTall: `Kuva on korkeampi kuin Instagram näyttää, joten keskikohta rajataan suhteeseen 4:5.`,
  keptFrame: `Kuvan aiempi Instagram-rajaus säilytetään.`,
  wide: `Se on leveämpi kuin Instagram näyttää, joten Instagram leikkaa reunat.`,
  tall: `Se on korkeampi kuin Instagram näyttää, joten Instagram leikkaa ylä- ja alareunan.`,
  autoApplied: `Automaattinen muokkaus tehty.`,
  keptEdit: `Kuvan aiempi muokkaus säilytetään.`,
  choose: `Valitse ensin kuva.`,
  running: `Valmis julkaistavaksi on vielä kesken. Odota, että se valmistuu.`,
  failed: (name: string) => `Kuvaa ${name} ei voitu valmistella julkaistavaksi. Sille ei tallennettu tiedostoa.`,
};
