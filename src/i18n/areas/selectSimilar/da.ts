import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  tool: `Vælg lignende område`,
  about: `Vælger tilstødende pixels med lignende farve og lysstyrke som det sted, du trykker på. Den finder eller omridser ikke motivet.`,
  start: `Vælg lignende område`,
  reading: `Fotoet gøres klar…`,
  ready: `Tryk på et område i fotoet. Tilstødende pixels med lignende farve og lysstyrke vælges.`,
  removeHint: `I tilstanden Fjern, eller med Alt holdt nede, fjerner et tryk et område.`,
  working: `Markeringen opdateres…`,
  scope: `Det, du trykker på`,
  scopeObject: `Genstand eller flade`,
  scopeBackground: `Himmel eller baggrund`,
  scopeNote: `Himmel eller baggrund følger bløde farveskift, som på en himmel. På et motiv kan den brede sig for langt.`,
  areas: (n: number) => `Valgte områder: ${n}`,
  newArea: `Nyt område`,
  tapLayer: `Tryk her for at vælge et lignende område`,
  keyboard: `Piletasterne flytter markøren. Enter vælger der; Alt og Enter fjerner et område.`,
  nothing: `Intet blev valgt der. Prøv et andet sted.`,
  spreads: (pct: number) => `Området bredte sig over mere end ${pct} % af fotoet, så intet blev ændret. Vælg Himmel eller baggrund til en himmel eller baggrund.`,
  large: (pct: number) => `Markeringen dækker omkring ${pct} % af fotoet. Tjek den, før du redigerer.`,
  failed: `Vælg lignende område stoppede. Intet blev ændret.`,
  layerName: `Lignende område`,
  layerNameOutside: `Uden for det lignende område`,
  nextTap: (scope: string) => `Næste tryk: ${scope}.`,
};
