import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  checking: `A' sgrùdadh an tùsail`,
  changed: `Dh'atharraich an tùsail`,
  unchecked: `Gun sgrùdadh fhathast`,
  checkingHint: `'S urrainn dhut a taghadh, a cur an dàrna taobh agus rangachadh a-nis. Fuirichidh às-phortadh agus Auto gus an tèid am faidhle air fad a sgrùdadh.`,
  changedHint: `Chan e seo am faidhle a chaidh a chur ris. Gus obrachadh air, thoir air falbh an dealbh seo agus cuir am faidhle ris a-rithist.`,
  uncheckedHint: `Cha deach am faidhle air fad a sgrùdadh. Sgrùdaidh às-phortadh agus Auto e an toiseach, agus fàgaidh iad às e mur gabh a leughadh.`,
  task: (n: number) => plural(n, { one: `A' sgrùdadh 1 tùsail`, other: `A' sgrùdadh ${n} tùsailean` }),
  group: `A' sgrùdadh nan tùsailean`,
  stage: `A' leughadh an tùsail air fad`,
  unreadable: (name: string) => `Cha b' urrainn dhuinn ${name} a leughadh, mar sin cha deach a sgrùdadh fhathast. Cha tèid às-phortadh gus an tèid a sgrùdadh.`,
  waitExport: (n: number) => plural(n, { one: `A' sgrùdadh 1 tùsail an toiseach. Tòisichidh an t-às-phortadh an uairsin.`, other: `A' sgrùdadh ${n} tùsailean an toiseach. Tòisichidh an t-às-phortadh an uairsin.` }),
  waitCull: (n: number) => plural(n, { one: `A' sgrùdadh 1 tùsail an toiseach. Tòisichidh an taghadh fèin-obrachail an uairsin.`, other: `A' sgrùdadh ${n} tùsailean an toiseach. Tòisichidh an taghadh fèin-obrachail an uairsin.` }),
  waitAuto: `A' sgrùdadh an tùsail seo an toiseach. Tòisichidh Auto an uairsin.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} agus ${more} a bharrachd` : names),
  notExported: (n: number, names: string) => plural(n, { one: `Cha deach 1 dealbh às-phortadh, oir dh'atharraich an tùsail aige no cha b' urrainn a sgrùdadh: ${names}.`, other: `Cha deach ${n} dealbhan às-phortadh, oir dh'atharraich na tùsailean aca no cha b' urrainn an sgrùdadh: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Cha deach dad às-phortadh, oir dh'atharraich an tùsail no cha b' urrainn a sgrùdadh: ${names}.`, other: `Cha deach dad às-phortadh, oir dh'atharraich na tùsailean no cha b' urrainn an sgrùdadh: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `Chaidh 1 dealbh fhàgail airson lèirmheas, oir cha deach an tùsail aige a sgrùdadh fhathast.`, other: `Chaidh ${n} dealbhan fhàgail airson lèirmheas, oir cha deach na tùsailean aca a sgrùdadh fhathast.` }),
  changedNotice: (name: string) => `Chan e ${name} am faidhle a chaidh a chur ris, mar sin cha do sheall Auto air. Thoir air falbh e agus cuir am faidhle ris a-rithist.`,
  reconnectChanged: (n: number) => plural(n, { one: `Dh'atharraich tùsail an deilbh seo às dèidh a chur ris, mar sin chan urrainnear a cheangal a-rithist. Thoir air falbh e agus cuir am faidhle ris a-rithist.`, other: `Dh'atharraich tùsailean ${n} dealbhan às dèidh an cur ris, mar sin chan urrainnear an ceangal a-rithist. Thoir air falbh iad agus cuir na faidhlichean ris a-rithist.` }),
};
