import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  heading: `Amannan an ion-phortaidh`,
  hint: `Dè cho fada 's a thug gach ceum dhen ion-phortadh mu dheireadh air an uidheam seo, airson a chur ann an aithisg. Chan eil dealbhan no ainmean fhaidhlichean na lùib.`,
  none: `Cha deach dad ion-phortadh on a chaidh an aplacaid fhosgladh.`,
  running: (n: number) => plural(n, { one: `Tha ion-phortadh de ${n} dealbh fhathast a' dol. Ma nì thu lethbhreac a-nis, gheibh thu na h-amannan gu ruige seo.`, other: `Tha ion-phortadh de ${n} dealbhan fhathast a' dol. Ma nì thu lethbhreac a-nis, gheibh thu na h-amannan gu ruige seo.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `An ion-phortadh mu dheireadh: ${n} dealbh air a chur ris ann an ${seconds} diogan.`, other: `An ion-phortadh mu dheireadh: ${n} dealbhan air an cur ris ann an ${seconds} diogan.` }),
  copy: `Dèan lethbhreac de na h-amannan ion-phortaidh`,
  copied: `Chaidh lethbhreac a dhèanamh de na h-amannan ion-phortaidh.`,
  copyFailed: `Cha b' urrainn dhuinn lethbhreac a dhèanamh. Tagh na h-amannan gu h-ìosal is dèan lethbhreac dhiubh.`,
};
