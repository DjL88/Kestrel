import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  heading: `Tiempos de importación`,
  hint: `Cuánto tardó cada paso de la última importación en este dispositivo, para pegarlo en un informe. No se incluyen fotos ni nombres de archivo.`,
  none: `No se ha importado nada desde que se abrió la aplicación.`,
  running: (n: number) => plural(n, { one: `Sigue en curso una importación de ${n} foto. Si copia ahora, obtendrá los tiempos hasta el momento.`, other: `Sigue en curso una importación de ${n} fotos. Si copia ahora, obtendrá los tiempos hasta el momento.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Última importación: ${n} foto añadida en ${seconds} segundos.`, other: `Última importación: ${n} fotos añadidas en ${seconds} segundos.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Última importación detenida: ${n} foto añadida en ${seconds} segundos.`, other: `Última importación detenida: ${n} fotos añadidas en ${seconds} segundos.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Última importación con problemas: ${n} foto añadida en ${seconds} segundos. Algunas fotos no se pudieron añadir.`, other: `Última importación con problemas: ${n} fotos añadidas en ${seconds} segundos. Algunas fotos no se pudieron añadir.` }),
  copy: `Copiar tiempos de importación`,
  copied: `Tiempos de importación copiados.`,
  copyFailed: `No se pudo copiar. Seleccione los tiempos de abajo y cópielos.`,
};
