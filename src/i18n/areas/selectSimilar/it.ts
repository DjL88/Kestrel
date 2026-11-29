import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Italian. DRAFT: written without a native speaker's check. */
export const it: AreaTranslation<typeof source> = {
  tool: `Seleziona area simile`,
  about: `Seleziona i pixel vicini di colore e luminosità simili al punto toccato. Non trova né contorna il soggetto.`,
  start: `Seleziona area simile`,
  reading: `Preparazione della foto…`,
  ready: `Tocca un'area della foto. Vengono selezionati i pixel vicini di colore e luminosità simili.`,
  removeHint: `In modalità Rimuovi, o tenendo premuto Alt, un tocco toglie un'area.`,
  working: `Aggiornamento della selezione…`,
  scope: `Cosa tocchi`,
  scopeObject: `Oggetto o zona`,
  scopeBackground: `Cielo o sfondo`,
  scopeNote: `Cielo o sfondo segue i passaggi graduali di colore, come in un cielo. Su un soggetto può allargarsi troppo.`,
  areas: (n: number) => `Aree selezionate: ${n}`,
  newArea: `Nuova area`,
  tapLayer: `Tocca qui per selezionare un'area simile`,
  keyboard: `Le frecce spostano il puntatore. Invio seleziona lì; Alt e Invio tolgono un'area.`,
  nothing: `Lì non è stato selezionato nulla. Prova un altro punto.`,
  spreads: (pct: number) => `Quell'area si estendeva oltre il ${pct}% della foto, quindi non è cambiato nulla. Per un cielo o uno sfondo, scegli Cielo o sfondo.`,
  large: (pct: number) => `La selezione copre circa il ${pct}% della foto. Controllala prima di modificare.`,
  failed: `Seleziona area simile si è fermato. Non è cambiato nulla.`,
  layerName: `Area simile`,
  layerNameOutside: `Fuori dall'area simile`,
  nextTap: (scope: string) => `Prossimo tocco: ${scope}.`,
};
