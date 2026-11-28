import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  button: `Valmis Instagramiin`,
  hint: `Muokkaa tämän kuvan, rajaa sen ja tallentaa sen Instagramia varten yhdellä kertaa.`,
  start: (n: number) => plural(n, { one: `Valmistellaan ${n} kuva Instagramiin.`, other: `Valmistellaan ${n} kuvaa Instagramiin.` }),
  portrait: `Rajattu kohteen ympäriltä suhteeseen 4:5.`,
  square: `Rajattu kohteen ympäriltä neliöksi.`,
  whole: `Koko kuva säilytetään, koska tiukempi rajaus leikkaisi kohdetta.`,
  noSubject: `Selvää kohdetta ei löytynyt, joten koko kuva säilytetään.`,
  tooTall: `Kuva on korkeampi kuin Instagram näyttää, joten keskikohta rajataan suhteeseen 4:5.`,
  ownFrame: `Oma Instagram-rajauksesi säilytetään.`,
  wide: `Se on leveämpi kuin Instagram näyttää, joten Instagram leikkaa reunat.`,
  autoApplied: `Automaattinen muokkaus tehty.`,
  ownEdit: `Oma muokkauksesi säilytetään.`,
  choose: `Valitse ensin kuva.`,
  running: `Valmis Instagramiin on vielä kesken. Odota, että se valmistuu.`,
  failed: (name: string) => `Kuvaa ${name} ei voitu valmistella Instagramiin. Mitään ei muutettu.`,
};
