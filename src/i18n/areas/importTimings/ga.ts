import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  heading: `Amanna iompórtála`,
  hint: `An fad a thóg gach céim den iompórtáil dheireanach ar an ngléas seo, le greamú i dtuairisc. Níl aon ghrianghraf ná ainm comhaid san áireamh.`,
  none: `Níor iompórtáladh aon rud ó osclaíodh an aip.`,
  running: (n: number) => plural(n, { one: `Tá iompórtáil ${n} ghrianghraf fós ar siúl. Má chóipeálann tú anois, gheobhaidh tú na hamanna go dtí seo.`, other: `Tá iompórtáil ${n} grianghraf fós ar siúl. Má chóipeálann tú anois, gheobhaidh tú na hamanna go dtí seo.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `An iompórtáil dheireanach: cuireadh ${n} ghrianghraf leis i ${seconds} soicind.`, other: `An iompórtáil dheireanach: cuireadh ${n} grianghraf leis i ${seconds} soicind.` }),
  copy: `Cóipeáil na hamanna iompórtála`,
  copied: `Cóipeáladh na hamanna iompórtála.`,
  copyFailed: `Níorbh fhéidir cóipeáil. Roghnaigh na hamanna thíos agus cóipeáil iad.`,
};
