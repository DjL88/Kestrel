import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  checking: `Yn gwirio'r gwreiddiol`,
  changed: `Mae'r gwreiddiol wedi newid`,
  unchecked: `Heb ei wirio eto`,
  checkingHint: `Gallwch ei dewis, ei rhoi o'r neilltu a'i graddio nawr. Mae allforio ac Auto yn aros nes i'r ffeil gyfan gael ei gwirio.`,
  changedHint: `Nid hon yw'r ffeil a ychwanegwyd. I weithio arni, tynnwch y llun hwn ac ychwanegwch y ffeil eto.`,
  uncheckedHint: `Nid yw'r ffeil gyfan wedi'i gwirio. Mae allforio ac Auto yn ei gwirio gyntaf, ac yn ei gadael allan os na ellir ei darllen.`,
  task: (n: number) => plural(n, { one: `Yn gwirio 1 gwreiddiol`, other: `Yn gwirio ${n} gwreiddiol` }),
  group: `Yn gwirio'r gwreiddiolion`,
  stage: `Yn darllen y gwreiddiol cyfan`,
  unreadable: (name: string) => `Nid oedd modd darllen ${name}, felly nid yw wedi'i wirio eto. Nid yw'n cael ei allforio nes iddo gael ei wirio.`,
  waitExport: (n: number) => plural(n, { one: `Yn gwirio 1 gwreiddiol yn gyntaf. Bydd yr allforio'n dechrau wedyn.`, other: `Yn gwirio ${n} gwreiddiol yn gyntaf. Bydd yr allforio'n dechrau wedyn.` }),
  waitCull: (n: number) => plural(n, { one: `Yn gwirio 1 gwreiddiol yn gyntaf. Bydd y dewis awtomatig yn dechrau wedyn.`, other: `Yn gwirio ${n} gwreiddiol yn gyntaf. Bydd y dewis awtomatig yn dechrau wedyn.` }),
  waitAuto: `Yn gwirio'r gwreiddiol hwn yn gyntaf. Bydd Auto yn dechrau wedyn.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} a ${more} arall` : names),
  notExported: (n: number, names: string) => plural(n, { one: `Ni chafodd 1 llun ei allforio, gan fod ei wreiddiol wedi newid neu nad oedd modd ei wirio: ${names}.`, other: `Ni chafodd ${n} llun eu hallforio, gan fod eu gwreiddiolion wedi newid neu nad oedd modd eu gwirio: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Ni chafodd dim ei allforio, gan fod y gwreiddiol wedi newid neu nad oedd modd ei wirio: ${names}.`, other: `Ni chafodd dim ei allforio, gan fod y gwreiddiolion wedi newid neu nad oedd modd eu gwirio: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `Gadawyd 1 llun i'w adolygu, gan nad yw ei wreiddiol wedi'i wirio eto.`, other: `Gadawyd ${n} llun i'w hadolygu, gan nad yw eu gwreiddiolion wedi'u gwirio eto.` }),
  changedNotice: (name: string) => `Nid ${name} yw'r ffeil a ychwanegwyd, felly ni edrychodd Auto arni. Tynnwch hi ac ychwanegwch y ffeil eto.`,
  reconnectChanged: (n: number) => plural(n, { one: `Newidiodd gwreiddiol y llun hwn ar ôl ei ychwanegu, felly nid oes modd ei ailgysylltu. Tynnwch ef ac ychwanegwch y ffeil eto.`, other: `Newidiodd gwreiddiolion ${n} llun ar ôl eu hychwanegu, felly nid oes modd eu hailgysylltu. Tynnwch nhw ac ychwanegwch y ffeiliau eto.` }),
};
