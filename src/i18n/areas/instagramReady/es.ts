import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  button: `Lista para publicar`,
  hint: `Edita esta foto, encuadra cada formato marcado alrededor del sujeto y los guarda en un solo paso.`,
  start: (n: number) => plural(n, { one: `Preparando ${n} foto para publicar.`, other: `Preparando ${n} fotos para publicar.` }),
  saved: (n: number) => plural(n, { one: `${n} foto guardada para Instagram.`, other: `${n} fotos guardadas para Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} formato encuadrado alrededor del sujeto.`, other: `${n} formatos encuadrados alrededor del sujeto.` }),
  formatsCut: (names: string) => `Parte del sujeto queda fuera de ${names}, así que revise allí el encuadre.`,
  formatsKept: (n: number) => plural(n, { one: `${n} conservó el encuadre que ya tenía.`, other: `${n} conservaron el encuadre que ya tenían.` }),
  formatsMiddle: `No se encontró un sujeto claro, así que cada formato marcado muestra el centro de la imagen.`,
  portrait: `Encuadrada en 4:5 alrededor del sujeto.`,
  square: `Encuadrada en cuadrado alrededor del sujeto.`,
  whole: `Se conserva la imagen entera, porque un encuadre más cerrado cortaría el sujeto.`,
  noSubject: `No se encontró un sujeto claro, así que se conserva la imagen entera.`,
  tooTall: `La imagen es más alta de lo que muestra Instagram, así que se encuadra el centro en 4:5.`,
  keptFrame: `Se conserva el encuadre para Instagram que ya tenía.`,
  wide: `Es más ancha de lo que muestra Instagram, así que Instagram recortará los lados.`,
  tall: `Es más alta de lo que muestra Instagram, así que Instagram recortará la parte de arriba y la de abajo.`,
  autoApplied: `Edición automática aplicada.`,
  keptEdit: `Se conserva la edición que esta foto ya tenía.`,
  choose: `Elija primero una foto.`,
  running: `Lista para publicar sigue trabajando. Espere a que termine.`,
  failed: (name: string) => `No se pudo preparar ${name} para publicar. No se guardó ningún archivo para ella.`,
};
