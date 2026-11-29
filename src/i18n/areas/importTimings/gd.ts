import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** "2 dhealbh", "3 dealbhan", "20 dealbh": Gaelic nouns change with the number (as in the export area). */
const photos = (count: number) => plural(count, { one: `${count} dealbh`, two: `${count} dhealbh`, few: `${count} dealbhan`, other: `${count} dealbh` });

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  heading: `Amannan an ion-phortaidh`,
  hint: `Dè cho fada 's a thug gach ceum dhen ion-phortadh mu dheireadh air an uidheam seo, airson a chur ann an aithisg. Chan eil dealbhan no ainmean fhaidhlichean na lùib.`,
  none: `Cha deach dad ion-phortadh on a chaidh an aplacaid fhosgladh.`,
  running: (n: number) => `Tha ion-phortadh de ${photos(n)} fhathast a' dol. Ma nì thu lethbhreac a-nis, gheibh thu na h-amannan gu ruige seo.`,
  finished: (n: number, seconds: string) => `An ion-phortadh mu dheireadh: chaidh ${photos(n)} a chur ris ann an ${seconds} diogan.`,
  stopped: (n: number, seconds: string) => `Chaidh stad a chur air an ion-phortadh mu dheireadh: chaidh ${photos(n)} a chur ris ann an ${seconds} diogan.`,
  failed: (n: number, seconds: string) => `Bha duilgheadasan leis an ion-phortadh mu dheireadh: chaidh ${photos(n)} a chur ris ann an ${seconds} diogan. Cha b' urrainn dhuinn cuid de na dealbhan a chur ris.`,
  copy: `Dèan lethbhreac de na h-amannan ion-phortaidh`,
  copied: `Chaidh lethbhreac a dhèanamh de na h-amannan ion-phortaidh.`,
  copyFailed: `Cha b' urrainn dhuinn lethbhreac a dhèanamh. Tagh na h-amannan gu h-ìosal is dèan lethbhreac dhiubh.`,
};
