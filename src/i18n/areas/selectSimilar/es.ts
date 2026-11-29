import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Spanish (usted). DRAFT: written without a native speaker's check. */
export const es: AreaTranslation<typeof source> = {
  tool: `Seleccionar zona similar`,
  about: `Selecciona los píxeles contiguos de color y brillo parecidos al punto que toca. No encuentra ni perfila el sujeto.`,
  start: `Seleccionar zona similar`,
  reading: `Preparando la foto…`,
  ready: `Toque una zona de la foto. Se seleccionan los píxeles contiguos de color y brillo parecidos.`,
  removeHint: `En modo Quitar, o con Alt pulsada, un toque quita una zona.`,
  working: `Actualizando la selección…`,
  scope: `Lo que toca`,
  scopeObject: `Objeto o zona`,
  scopeBackground: `Cielo o fondo`,
  scopeNote: `Cielo o fondo sigue cambios suaves de color, como un cielo. Sobre un sujeto puede extenderse demasiado.`,
  areas: (n: number) => `Zonas seleccionadas: ${n}`,
  newArea: `Zona nueva`,
  tapLayer: `Toque aquí para seleccionar una zona similar`,
  keyboard: `Las flechas mueven el puntero. Intro selecciona ahí; Alt e Intro quitan una zona.`,
  nothing: `No se seleccionó nada ahí. Pruebe otro punto.`,
  spreads: (pct: number) => `Esa zona se extendía por más del ${pct} % de la foto, así que no se cambió nada. Para un cielo o un fondo, elija Cielo o fondo.`,
  large: (pct: number) => `La selección cubre aproximadamente el ${pct} % de la foto. Revísela antes de editar.`,
  failed: `Seleccionar zona similar se detuvo. No se cambió nada.`,
  layerName: `Zona similar`,
  layerNameOutside: `Fuera de la zona similar`,
  nextTap: (scope: string) => `Próximo toque: ${scope}.`,
};
