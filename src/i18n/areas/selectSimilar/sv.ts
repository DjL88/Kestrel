import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  tool: `Välj liknande område`,
  about: `Väljer angränsande pixlar med liknande färg och ljusstyrka som stället du trycker på. Den hittar eller ritar inte runt motivet.`,
  start: `Välj liknande område`,
  reading: `Fotot görs klart…`,
  ready: `Tryck på ett område i fotot. Angränsande pixlar med liknande färg och ljusstyrka väljs.`,
  removeHint: `I läget Ta bort, eller med Alt nedtryckt, tar ett tryck bort ett område.`,
  working: `Markeringen uppdateras…`,
  scope: `Det du trycker på`,
  scopeObject: `Föremål eller yta`,
  scopeBackground: `Himmel eller bakgrund`,
  scopeNote: `Himmel eller bakgrund följer mjuka färgskiften, som på en himmel. På ett motiv kan den sprida sig för långt.`,
  areas: (n: number) => `Valda områden: ${n}`,
  newArea: `Nytt område`,
  tapLayer: `Tryck här för att välja ett liknande område`,
  keyboard: `Piltangenterna flyttar pekaren. Enter väljer där; Alt och Enter tar bort ett område.`,
  nothing: `Inget valdes där. Prova ett annat ställe.`,
  spreads: (pct: number) => `Området spred sig över mer än ${pct} % av fotot, så inget ändrades. Välj Himmel eller bakgrund för en himmel eller bakgrund.`,
  large: (pct: number) => `Markeringen täcker ungefär ${pct} % av fotot. Kontrollera den innan du redigerar.`,
  failed: `Välj liknande område stoppade. Inget ändrades.`,
  layerName: `Liknande område`,
  layerNameOutside: `Utanför det liknande området`,
  nextTap: (scope: string) => `Nästa tryck: ${scope}.`,
};
