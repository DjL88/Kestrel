import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  checking: `Comprobando el original`,
  changed: `Original cambiado`,
  checkingHint: `Ya puede elegirla, apartarla y valorarla. Exportar y Auto esperan a que se compruebe el archivo entero.`,
  changedHint: `Este archivo no es el que se añadió. Vuelva a conectar el original antes de editarlo o exportarlo.`,
  task: (n: number) => plural(n, { one: `Comprobando 1 original`, other: `Comprobando ${n} originales` }),
  group: `Comprobando originales`,
  stage: `Leyendo el original entero`,
  unreadable: (name: string) => `No se pudo leer ${name}, así que aún no está comprobado. La exportación lo espera.`,
  waitExport: (n: number) => plural(n, { one: `Primero se comprueba 1 original. Después empieza la exportación.`, other: `Primero se comprueban ${n} originales. Después empieza la exportación.` }),
  waitCull: (n: number) => plural(n, { one: `Primero se comprueba 1 original. Después empieza la selección automática.`, other: `Primero se comprueban ${n} originales. Después empieza la selección automática.` }),
  notExported: (names: string) => `No exportadas, porque el original cambió o no se pudo comprobar: ${names}.`,
  changedNotice: (name: string) => `${name} no es el archivo que se añadió, así que Auto no lo miró. Vuelva a conectar el original.`,
};
