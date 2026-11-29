import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Irish. DRAFT: written without a native speaker's check. */
export const ga: AreaTranslation<typeof source> = {
  checking: `Ag seiceáil an bhunleagain`,
  changed: `Athraíodh an bunleagan`,
  checkingHint: `Is féidir leat é a roghnú, a chur i leataobh agus a rátáil anois. Fanann easpórtáil agus Auto go seiceáiltear an comhad ar fad.`,
  changedHint: `Ní hé seo an comhad a cuireadh leis. Athcheangail an bunleagan sula ndéanann tú eagarthóireacht air nó é a easpórtáil.`,
  task: (n: number) => plural(n, { one: `Ag seiceáil 1 bhunleagan`, other: `Ag seiceáil ${n} bunleagan` }),
  group: `Ag seiceáil na mbunleagan`,
  stage: `Ag léamh an bhunleagain ar fad`,
  unreadable: (name: string) => `Níorbh fhéidir ${name} a léamh, mar sin níl sé seiceáilte fós. Fanann an easpórtáil air.`,
  waitExport: (n: number) => plural(n, { one: `Ag seiceáil 1 bhunleagan ar dtús. Tosóidh an easpórtáil ansin.`, other: `Ag seiceáil ${n} bunleagan ar dtús. Tosóidh an easpórtáil ansin.` }),
  waitCull: (n: number) => plural(n, { one: `Ag seiceáil 1 bhunleagan ar dtús. Tosóidh an roghnú uathoibríoch ansin.`, other: `Ag seiceáil ${n} bunleagan ar dtús. Tosóidh an roghnú uathoibríoch ansin.` }),
  notExported: (names: string) => `Níor easpórtáladh iad, mar d'athraigh an bunleagan nó níorbh fhéidir é a sheiceáil: ${names}.`,
  changedNotice: (name: string) => `Ní hé ${name} an comhad a cuireadh leis, mar sin níor fhéach Auto air. Athcheangail an bunleagan.`,
};
