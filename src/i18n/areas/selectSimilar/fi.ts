import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  tool: `Valitse samankaltainen alue`,
  about: `Valitsee vierekkäiset pikselit, joiden väri ja kirkkaus ovat lähellä napautettua kohtaa. Se ei tunnista eikä rajaa kohdetta.`,
  start: `Valitse samankaltainen alue`,
  reading: `Kuvaa valmistellaan…`,
  ready: `Napauta kuvan aluetta. Vierekkäiset pikselit, joiden väri ja kirkkaus ovat samankaltaiset, valitaan.`,
  removeHint: `Poista-tilassa tai Alt pohjassa napautus poistaa alueen.`,
  working: `Valintaa päivitetään…`,
  scope: `Mitä napautat`,
  scopeObject: `Esine tai alue`,
  scopeBackground: `Taivas tai tausta`,
  scopeNote: `Taivas tai tausta seuraa pehmeitä värin muutoksia, kuten taivaalla. Kohteessa se voi levitä liian laajalle.`,
  areas: (n: number) => `Valittuja alueita: ${n}`,
  newArea: `Uusi alue`,
  tapLayer: `Napauta tästä valitaksesi samankaltaisen alueen`,
  keyboard: `Nuolinäppäimet siirtävät osoitinta. Enter valitsee siitä; Alt ja Enter poistavat alueen.`,
  nothing: `Siitä ei valittu mitään. Kokeile toista kohtaa.`,
  spreads: (pct: number) => `Alue levisi yli ${pct} %:iin kuvasta, joten mitään ei muutettu. Valitse taivaalle tai taustalle Taivas tai tausta.`,
  large: (pct: number) => `Valinta kattaa noin ${pct} % kuvasta. Tarkista se ennen muokkausta.`,
  failed: `Samankaltaisen alueen valinta pysähtyi. Mitään ei muutettu.`,
  layerName: `Samankaltainen alue`,
  layerNameOutside: `Samankaltaisen alueen ulkopuoli`,
  nextTap: (scope: string) => `Seuraava napautus: ${scope}.`,
};
