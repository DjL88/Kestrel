import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  tool: `Roghnaigh limistéar cosúil`,
  about: `Roghnaíonn sé picteilíní tadhlacha a bhfuil dath agus gile cosúil leis an spota a thapálann tú acu. Ní aimsíonn agus ní imlíníonn sé an t-ábhar.`,
  start: `Roghnaigh limistéar cosúil`,
  reading: `Ag ullmhú an ghrianghraif…`,
  ready: `Tapáil limistéar ar an ngrianghraf. Roghnaítear picteilíní tadhlacha a bhfuil dath agus gile cosúil acu.`,
  removeHint: `Sa mhód Bain, nó le Alt coinnithe síos, baineann tapáil limistéar.`,
  working: `Ag nuashonrú an roghnúcháin…`,
  scope: `An rud a thapálann tú`,
  scopeObject: `Rud nó paiste`,
  scopeBackground: `Spéir nó cúlra`,
  scopeNote: `Leanann Spéir nó cúlra athruithe réidhe datha, mar spéir. Ar ábhar féadfaidh sé leathadh rófhada.`,
  areas: (n: number) => `Limistéir roghnaithe: ${n}`,
  newArea: `Limistéar nua`,
  tapLayer: `Tapáil anseo chun limistéar cosúil a roghnú`,
  keyboard: `Bogann na saigheadeochracha an pointeoir. Roghnaíonn Enter ansin; baineann Alt agus Enter limistéar.`,
  nothing: `Níor roghnaíodh aon rud ansin. Bain triail as spota eile.`,
  spreads: (pct: number) => `Leath an limistéar sin thar níos mó ná ${pct}% den ghrianghraf, mar sin níor athraíodh aon rud. Le haghaidh spéire nó cúlra, roghnaigh Spéir nó cúlra.`,
  large: (pct: number) => `Clúdaíonn an roghnúchán thart ar ${pct}% den ghrianghraf. Seiceáil é sula ndéanann tú eagarthóireacht.`,
  failed: `Stad Roghnaigh limistéar cosúil. Níor athraíodh aon rud.`,
  layerName: `Limistéar cosúil`,
  layerNameOutside: `Lasmuigh den limistéar cosúil`,
  nextTap: (scope: string) => `An chéad tapáil eile: ${scope}.`,
};
