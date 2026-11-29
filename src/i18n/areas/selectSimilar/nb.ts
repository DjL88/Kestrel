import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  tool: `Velg lignende område`,
  about: `Velger tilstøtende piksler med lignende farge og lysstyrke som stedet du trykker på. Den finner eller omriser ikke motivet.`,
  start: `Velg lignende område`,
  reading: `Bildet gjøres klart…`,
  ready: `Trykk på et område i bildet. Tilstøtende piksler med lignende farge og lysstyrke velges.`,
  removeHint: `I modusen Fjern, eller med Alt holdt nede, fjerner et trykk et område.`,
  working: `Utvalget oppdateres…`,
  scope: `Det du trykker på`,
  scopeObject: `Gjenstand eller flate`,
  scopeBackground: `Himmel eller bakgrunn`,
  scopeNote: `Himmel eller bakgrunn følger myke fargeskift, som på en himmel. På et motiv kan den spre seg for langt.`,
  areas: (n: number) => `Valgte områder: ${n}`,
  newArea: `Nytt område`,
  tapLayer: `Trykk her for å velge et lignende område`,
  keyboard: `Piltastene flytter pekeren. Enter velger der; Alt og Enter fjerner et område.`,
  nothing: `Ingenting ble valgt der. Prøv et annet sted.`,
  spreads: (pct: number) => `Området spredte seg over mer enn ${pct} % av bildet, så ingenting ble endret. Velg Himmel eller bakgrunn for en himmel eller bakgrunn.`,
  large: (pct: number) => `Utvalget dekker omtrent ${pct} % av bildet. Sjekk det før du redigerer.`,
  failed: `Velg lignende område stoppet. Ingenting ble endret.`,
  layerName: `Lignende område`,
  layerNameOutside: `Utenfor det lignende området`,
  nextTap: (scope: string) => `Neste trykk: ${scope}.`,
};
