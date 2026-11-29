import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  checking: `Ag seiceáil an bhunleagain`,
  changed: `Athraíodh an bunleagan`,
  unchecked: `Gan seiceáil fós`,
  checkingHint: `Is féidir leat é a roghnú, a chur i leataobh agus a rátáil anois. Fanann easpórtáil agus Auto go seiceáiltear an comhad ar fad.`,
  changedHint: `Ní hé seo an comhad a cuireadh leis. Chun oibriú air, bain an grianghraf seo agus cuir an comhad leis arís.`,
  uncheckedHint: `Níor seiceáladh an comhad ar fad. Seiceálann easpórtáil agus Auto é ar dtús, agus fágann siad amach é mura féidir é a léamh.`,
  task: (n: number) => plural(n, { one: `Ag seiceáil 1 bhunleagan`, other: `Ag seiceáil ${n} bunleagan` }),
  group: `Ag seiceáil na mbunleagan`,
  stage: `Ag léamh an bhunleagain ar fad`,
  unreadable: (name: string) => `Níorbh fhéidir ${name} a léamh, mar sin níl sé seiceáilte fós. Ní easpórtáiltear é go dtí go seiceáiltear é.`,
  waitExport: (n: number) => plural(n, { one: `Ag seiceáil 1 bhunleagan ar dtús. Tosóidh an easpórtáil ansin.`, other: `Ag seiceáil ${n} bunleagan ar dtús. Tosóidh an easpórtáil ansin.` }),
  waitCull: (n: number) => plural(n, { one: `Ag seiceáil 1 bhunleagan ar dtús. Tosóidh an roghnú uathoibríoch ansin.`, other: `Ag seiceáil ${n} bunleagan ar dtús. Tosóidh an roghnú uathoibríoch ansin.` }),
  waitAuto: `Ag seiceáil an bhunleagain seo ar dtús. Tosóidh Auto ansin.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} agus ${more} eile` : names),
  notExported: (n: number, names: string) => plural(n, { one: `Níor easpórtáladh 1 ghrianghraf, mar d'athraigh a bhunleagan nó níorbh fhéidir é a sheiceáil: ${names}.`, other: `Níor easpórtáladh ${n} grianghraf, mar d'athraigh a mbunleaganacha nó níorbh fhéidir iad a sheiceáil: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Níor easpórtáladh tada, mar d'athraigh an bunleagan nó níorbh fhéidir é a sheiceáil: ${names}.`, other: `Níor easpórtáladh tada, mar d'athraigh na bunleaganacha nó níorbh fhéidir iad a sheiceáil: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `Fágadh 1 ghrianghraf le hathbhreithniú, mar níl a bhunleagan seiceáilte fós.`, other: `Fágadh ${n} grianghraf le hathbhreithniú, mar níl a mbunleaganacha seiceáilte fós.` }),
  changedNotice: (name: string) => `Ní hé ${name} an comhad a cuireadh leis, mar sin níor fhéach Auto air. Bain é agus cuir an comhad leis arís.`,
  reconnectChanged: (n: number) => plural(n, { one: `D'athraigh bunleagan an ghrianghraif seo tar éis é a chur leis, mar sin ní féidir é a athcheangal. Bain é agus cuir an comhad leis arís.`, other: `D'athraigh bunleaganacha ${n} grianghraf tar éis iad a chur leis, mar sin ní féidir iad a athcheangal. Bain iad agus cuir na comhaid leis arís.` }),
};
