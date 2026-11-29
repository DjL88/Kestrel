import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  button: `Lista para Instagram`,
  hint: `Edita esta foto, la encuadra y la guarda para Instagram en un solo paso.`,
  start: (n: number) => plural(n, { one: `Preparando ${n} foto para Instagram.`, other: `Preparando ${n} fotos para Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} foto guardada para Instagram.`, other: `${n} fotos guardadas para Instagram.` }),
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
  running: `Lista para Instagram sigue trabajando. Espere a que termine.`,
  failed: (name: string) => `No se pudo preparar ${name} para Instagram. No se guardó ningún archivo para ella.`,
};
