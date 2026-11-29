import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  checking: `Comprobando el original`,
  changed: `Original cambiado`,
  unchecked: `Aún sin comprobar`,
  checkingHint: `Ya puede elegirla, apartarla y valorarla. Exportar y Auto esperan a que se compruebe el archivo entero.`,
  changedHint: `Este archivo no es el que se añadió. Para trabajar con ella, quite esta foto y vuelva a añadir el archivo.`,
  uncheckedHint: `El archivo entero no se ha comprobado. Exportar y Auto lo comprueban primero, y lo dejan fuera si no se puede leer.`,
  task: (n: number) => plural(n, { one: `Comprobando 1 original`, other: `Comprobando ${n} originales` }),
  group: `Comprobando originales`,
  stage: `Leyendo el original entero`,
  unreadable: (name: string) => `No se pudo leer ${name}, así que aún no está comprobado. No se exporta hasta que se compruebe.`,
  waitExport: (n: number) => plural(n, { one: `Primero se comprueba 1 original. Después empieza la exportación.`, other: `Primero se comprueban ${n} originales. Después empieza la exportación.` }),
  waitCull: (n: number) => plural(n, { one: `Primero se comprueba 1 original. Después empieza la selección automática.`, other: `Primero se comprueban ${n} originales. Después empieza la selección automática.` }),
  waitAuto: `Primero se comprueba este original. Auto empieza después.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} y ${more} más` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 foto no se exportó, porque su original cambió o no se pudo comprobar: ${names}.`, other: `${n} fotos no se exportaron, porque sus originales cambiaron o no se pudieron comprobar: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `No se exportó nada, porque el original cambió o no se pudo comprobar: ${names}.`, other: `No se exportó nada, porque los originales cambiaron o no se pudieron comprobar: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 foto queda por revisar, porque su original aún no está comprobado.`, other: `${n} fotos quedan por revisar, porque sus originales aún no están comprobados.` }),
  changedNotice: (name: string) => `${name} no es el archivo que se añadió, así que Auto no lo miró. Quítelo y vuelva a añadir el archivo.`,
  reconnectChanged: (n: number) => plural(n, { one: `El original de esta foto cambió después de añadirla, así que no se puede volver a conectar. Quítela y vuelva a añadir el archivo.`, other: `Los originales de ${n} fotos cambiaron después de añadirlas, así que no se pueden volver a conectar. Quítelas y vuelva a añadir los archivos.` }),
};
