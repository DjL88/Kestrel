import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  checking: `Frumrit athugað`,
  changed: `Frumriti breytt`,
  checkingHint: `Þú getur nú þegar valið hana, lagt til hliðar og gefið einkunn. Útflutningur og Auto bíða þar til öll skráin er athuguð.`,
  changedHint: `Þessi skrá er ekki sú sem var bætt við. Tengdu frumritið aftur áður en þú breytir því eða flytur út.`,
  task: (n: number) => plural(n, { one: `Athuga 1 frumrit`, other: `Athuga ${n} frumrit` }),
  group: `Athuga frumrit`,
  stage: `Les allt frumritið`,
  unreadable: (name: string) => `Ekki tókst að lesa ${name}, svo það er ekki athugað enn. Útflutningurinn bíður eftir því.`,
  waitExport: (n: number) => plural(n, { one: `Fyrst er 1 frumrit athugað. Síðan hefst útflutningurinn.`, other: `Fyrst eru ${n} frumrit athuguð. Síðan hefst útflutningurinn.` }),
  waitCull: (n: number) => plural(n, { one: `Fyrst er 1 frumrit athugað. Síðan hefst sjálfvirkt val.`, other: `Fyrst eru ${n} frumrit athuguð. Síðan hefst sjálfvirkt val.` }),
  notExported: (names: string) => `Ekki flutt út, því frumritið breyttist eða var ekki hægt að athuga: ${names}.`,
  changedNotice: (name: string) => `${name} er ekki skráin sem var bætt við, svo Auto skoðaði hana ekki. Tengdu frumritið aftur.`,
};
