import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** "3 ghrianghraf", "7 ngrianghraf", "20 grianghraf": Irish nouns change with the number (as in the export area). */
const photos = (count: number) => plural(count, { one: `${count} ghrianghraf`, two: `${count} ghrianghraf`, few: `${count} ghrianghraf`, many: `${count} ngrianghraf`, other: `${count} grianghraf` });

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  heading: `Amanna iompórtála`,
  hint: `An fad a thóg gach céim den iompórtáil dheireanach ar an ngléas seo, le greamú i dtuairisc. Níl aon ghrianghraf ná ainm comhaid san áireamh.`,
  none: `Níor iompórtáladh aon rud ó osclaíodh an aip.`,
  running: (n: number) => `Tá iompórtáil ${photos(n)} fós ar siúl. Má chóipeálann tú anois, gheobhaidh tú na hamanna go dtí seo.`,
  finished: (n: number, seconds: string) => `An iompórtáil dheireanach: cuireadh ${photos(n)} leis i ${seconds} soicind.`,
  stopped: (n: number, seconds: string) => `Stopadh an iompórtáil dheireanach: cuireadh ${photos(n)} leis i ${seconds} soicind.`,
  failed: (n: number, seconds: string) => `Bhí fadhbanna leis an iompórtáil dheireanach: cuireadh ${photos(n)} leis i ${seconds} soicind. Níorbh fhéidir roinnt grianghraf a chur leis.`,
  copy: `Cóipeáil na hamanna iompórtála`,
  copied: `Cóipeáladh na hamanna iompórtála.`,
  copyFailed: `Níorbh fhéidir cóipeáil. Roghnaigh na hamanna thíos agus cóipeáil iad.`,
};
