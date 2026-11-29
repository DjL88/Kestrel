import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  tool: `Tagh raon coltach`,
  about: `Taghaidh e piogsailean ri taobh a chèile le dath is soilleireachd coltach ris a' bhad air an tap thu. Cha lorg is cha chuir e loidhne mun chuspair.`,
  start: `Tagh raon coltach`,
  reading: `Ag ullachadh an deilbh…`,
  ready: `Tap raon air an dealbh. Thèid piogsailean ri taobh a chèile le dath is soilleireachd coltach a thaghadh.`,
  removeHint: `Sa mhodh Thoir air falbh, no le Alt ga chumail, bheir tap raon air falbh.`,
  working: `Ag ùrachadh an taghaidh…`,
  scope: `Na thapas tu`,
  scopeObject: `Rud no pìos`,
  scopeBackground: `Speur no cùl-raon`,
  scopeNote: `Leanaidh Speur no cùl-raon atharrachaidhean caomh ann an dath, mar speur. Air cuspair, faodaidh e sgaoileadh ro fhada.`,
  areas: (n: number) => `Raointean air an taghadh: ${n}`,
  newArea: `Raon ùr`,
  tapLayer: `Tap an seo gus raon coltach a thaghadh`,
  keyboard: `Gluaisidh na h-iuchraichean saighde an tomhaire. Taghaidh Enter an sin; bheir Alt is Enter raon air falbh.`,
  nothing: `Cha deach dad a thaghadh an sin. Feuch bad eile.`,
  spreads: (pct: number) => `Sgaoil an raon sin thar barrachd air ${pct}% dhen dealbh, mar sin cha deach dad atharrachadh. Airson speur no cùl-raon, tagh Speur no cùl-raon.`,
  large: (pct: number) => `Tha an taghadh a' còmhdachadh mu ${pct}% dhen dealbh. Thoir sùil air mus deasaich thu.`,
  failed: `Stad Tagh raon coltach. Cha deach dad atharrachadh.`,
  layerName: `Raon coltach`,
  layerNameOutside: `Taobh a-muigh an raoin choltaich`,
  nextTap: (scope: string) => `An ath-thapadh: ${scope}.`,
};
