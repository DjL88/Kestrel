import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  checking: `Frumrit athugað`,
  changed: `Frumriti breytt`,
  unchecked: `Ekki athugað enn`,
  checkingHint: `Þú getur nú þegar valið hana, lagt til hliðar og gefið einkunn. Útflutningur og Auto bíða þar til öll skráin er athuguð.`,
  changedHint: `Þessi skrá er ekki sú sem var bætt við. Fjarlægðu myndina og bættu skránni við aftur til að vinna með hana.`,
  uncheckedHint: `Öll skráin hefur ekki verið athuguð. Útflutningur og Auto athuga hana fyrst og sleppa henni ef ekki er hægt að lesa hana.`,
  task: (n: number) => plural(n, { one: `Athuga 1 frumrit`, other: `Athuga ${n} frumrit` }),
  group: `Athuga frumrit`,
  stage: `Les allt frumritið`,
  unreadable: (name: string) => `Ekki tókst að lesa ${name}, svo það er ekki athugað enn. Það er ekki flutt út fyrr en það hefur verið athugað.`,
  waitExport: (n: number) => plural(n, { one: `Fyrst er 1 frumrit athugað. Síðan hefst útflutningurinn.`, other: `Fyrst eru ${n} frumrit athuguð. Síðan hefst útflutningurinn.` }),
  waitCull: (n: number) => plural(n, { one: `Fyrst er 1 frumrit athugað. Síðan hefst sjálfvirkt val.`, other: `Fyrst eru ${n} frumrit athuguð. Síðan hefst sjálfvirkt val.` }),
  waitAuto: `Fyrst er þetta frumrit athugað. Síðan hefst Auto.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} og ${more} til viðbótar` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 mynd var ekki flutt út, því frumritið breyttist eða var ekki hægt að athuga: ${names}.`, other: `${n} myndir voru ekki fluttar út, því frumritin breyttust eða var ekki hægt að athuga: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Ekkert var flutt út, því frumritið breyttist eða var ekki hægt að athuga: ${names}.`, other: `Ekkert var flutt út, því frumritin breyttust eða var ekki hægt að athuga: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 mynd bíður yfirferðar, því frumritið er ekki athugað enn.`, other: `${n} myndir bíða yfirferðar, því frumritin eru ekki athuguð enn.` }),
  changedNotice: (name: string) => `${name} er ekki skráin sem var bætt við, svo Auto skoðaði hana ekki. Fjarlægðu hana og bættu skránni við aftur.`,
  reconnectChanged: (n: number) => plural(n, { one: `Frumrit þessarar myndar breyttist eftir að henni var bætt við, svo ekki er hægt að tengja hana aftur. Fjarlægðu hana og bættu skránni við aftur.`, other: `Frumrit ${n} mynda breyttust eftir að þeim var bætt við, svo ekki er hægt að tengja þær aftur. Fjarlægðu þær og bættu skránum við aftur.` }),
};
