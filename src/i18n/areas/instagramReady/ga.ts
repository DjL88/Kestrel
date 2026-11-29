import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  button: `Réidh d'Instagram`,
  hint: `Cuireann sé an grianghraf seo in eagar, frámaíonn sé é agus sábhálann sé d'Instagram é in aon chéim amháin.`,
  start: (n: number) => plural(n, { one: `${n} ghrianghraf á ullmhú d'Instagram.`, other: `${n} grianghraf á n-ullmhú d'Instagram.` }),
  saved: (n: number) => plural(n, { one: `Sábháladh ${n} ghrianghraf d'Instagram.`, other: `Sábháladh ${n} grianghraf d'Instagram.` }),
  portrait: `Frámaithe 4:5 timpeall an ábhair.`,
  square: `Frámaithe cearnógach timpeall an ábhair.`,
  whole: `Coinnítear an pictiúr iomlán, mar ghearrfadh fráma níos doichte an t-ábhar.`,
  noSubject: `Níor aimsíodh ábhar soiléir, mar sin coinnítear an pictiúr iomlán.`,
  tooTall: `Tá an pictiúr níos airde ná mar a thaispeánann Instagram, mar sin frámaítear an lár 4:5.`,
  keptFrame: `Coinnítear an frámú Instagram a bhí air cheana.`,
  wide: `Tá sé níos leithne ná mar a thaispeánann Instagram, mar sin gearrfaidh Instagram na taobhanna.`,
  tall: `Tá sé níos airde ná mar a thaispeánann Instagram, mar sin gearrfaidh Instagram an barr agus an bun.`,
  autoApplied: `Cuireadh eagarthóireacht uathoibríoch i bhfeidhm.`,
  keptEdit: `Coinnítear an eagarthóireacht a bhí ar an ngrianghraf seo cheana.`,
  choose: `Roghnaigh grianghraf ar dtús.`,
  running: `Tá Réidh d'Instagram fós ag obair. Fan go gcríochnóidh sé.`,
  failed: (name: string) => `Níorbh fhéidir ${name} a ullmhú d'Instagram. Níor sábháladh aon chomhad dó.`,
};
