import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  checking: `A' sgrùdadh an tùsail`,
  changed: `Dh'atharraich an tùsail`,
  checkingHint: `'S urrainn dhut a taghadh, a cur an dàrna taobh agus rangachadh a-nis. Fuirichidh às-phortadh agus Auto gus an tèid am faidhle air fad a sgrùdadh.`,
  changedHint: `Chan e seo am faidhle a chaidh a chur ris. Ceangail an tùsail a-rithist mus deasaich no mus às-phortaich thu e.`,
  task: (n: number) => plural(n, { one: `A' sgrùdadh 1 tùsail`, other: `A' sgrùdadh ${n} tùsailean` }),
  group: `A' sgrùdadh nan tùsailean`,
  stage: `A' leughadh an tùsail air fad`,
  unreadable: (name: string) => `Cha b' urrainn dhuinn ${name} a leughadh, mar sin cha deach a sgrùdadh fhathast. Fuirichidh an t-às-phortadh air.`,
  waitExport: (n: number) => plural(n, { one: `A' sgrùdadh 1 tùsail an toiseach. Tòisichidh an t-às-phortadh an uairsin.`, other: `A' sgrùdadh ${n} tùsailean an toiseach. Tòisichidh an t-às-phortadh an uairsin.` }),
  waitCull: (n: number) => plural(n, { one: `A' sgrùdadh 1 tùsail an toiseach. Tòisichidh an taghadh fèin-obrachail an uairsin.`, other: `A' sgrùdadh ${n} tùsailean an toiseach. Tòisichidh an taghadh fèin-obrachail an uairsin.` }),
  notExported: (names: string) => `Cha deach an às-phortadh, oir dh'atharraich an tùsail no cha b' urrainn a sgrùdadh: ${names}.`,
  changedNotice: (name: string) => `Chan e ${name} am faidhle a chaidh a chur ris, mar sin cha do sheall Auto air. Ceangail an tùsail a-rithist.`,
};
