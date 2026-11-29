import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  checking: `Yn gwirio'r gwreiddiol`,
  changed: `Mae'r gwreiddiol wedi newid`,
  checkingHint: `Gallwch ei dewis, ei rhoi o'r neilltu a'i graddio nawr. Mae allforio ac Auto yn aros nes i'r ffeil gyfan gael ei gwirio.`,
  changedHint: `Nid hon yw'r ffeil a ychwanegwyd. Ailgysylltwch y gwreiddiol cyn ei golygu neu ei hallforio.`,
  task: (n: number) => plural(n, { one: `Yn gwirio 1 gwreiddiol`, other: `Yn gwirio ${n} gwreiddiol` }),
  group: `Yn gwirio'r gwreiddiolion`,
  stage: `Yn darllen y gwreiddiol cyfan`,
  unreadable: (name: string) => `Nid oedd modd darllen ${name}, felly nid yw wedi'i wirio eto. Mae'r allforio yn aros amdano.`,
  waitExport: (n: number) => plural(n, { one: `Yn gwirio 1 gwreiddiol yn gyntaf. Bydd yr allforio'n dechrau wedyn.`, other: `Yn gwirio ${n} gwreiddiol yn gyntaf. Bydd yr allforio'n dechrau wedyn.` }),
  waitCull: (n: number) => plural(n, { one: `Yn gwirio 1 gwreiddiol yn gyntaf. Bydd y dewis awtomatig yn dechrau wedyn.`, other: `Yn gwirio ${n} gwreiddiol yn gyntaf. Bydd y dewis awtomatig yn dechrau wedyn.` }),
  notExported: (names: string) => `Heb eu hallforio, gan fod y gwreiddiol wedi newid neu nad oedd modd ei wirio: ${names}.`,
  changedNotice: (name: string) => `Nid ${name} yw'r ffeil a ychwanegwyd, felly ni edrychodd Auto arni. Ailgysylltwch y gwreiddiol.`,
};
