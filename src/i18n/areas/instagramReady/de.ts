import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  button: `Bereit zum Posten`,
  hint: `Bearbeitet dieses Foto, schneidet jedes angehakte Format um das Motiv zu und speichert alles in einem Schritt.`,
  start: (n: number) => plural(n, { one: `${n} Foto wird zum Posten vorbereitet.`, other: `${n} Fotos werden zum Posten vorbereitet.` }),
  saved: (n: number) => plural(n, { one: `${n} Foto für Instagram gespeichert.`, other: `${n} Fotos für Instagram gespeichert.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} Format um das Motiv zugeschnitten.`, other: `${n} Formate um das Motiv zugeschnitten.` }),
  formatsCut: (names: string) => `Ein Teil des Motivs liegt außerhalb von ${names}. Prüfen Sie dort den Ausschnitt.`,
  formatsKept: (n: number) => plural(n, { one: `${n} behielt den Ausschnitt, den es bereits hatte.`, other: `${n} behielten den Ausschnitt, den sie bereits hatten.` }),
  formatsMiddle: `Es wurde kein klares Motiv gefunden, daher zeigt jedes angehakte Format die Bildmitte.`,
  portrait: `Im Format 4:5 um das Motiv zugeschnitten.`,
  square: `Quadratisch um das Motiv zugeschnitten.`,
  whole: `Das ganze Bild bleibt erhalten, weil ein engerer Ausschnitt das Motiv anschneiden würde.`,
  noSubject: `Es wurde kein klares Motiv gefunden, daher bleibt das ganze Bild erhalten.`,
  tooTall: `Das Bild ist höher, als Instagram zeigt, daher wird die Mitte im Format 4:5 zugeschnitten.`,
  keptFrame: `Der Instagram-Ausschnitt, den es bereits hatte, bleibt erhalten.`,
  wide: `Es ist breiter, als Instagram zeigt, daher schneidet Instagram die Seiten ab.`,
  tall: `Es ist höher, als Instagram zeigt, daher schneidet Instagram oben und unten ab.`,
  autoApplied: `Auto-Bearbeitung angewendet.`,
  keptEdit: `Die Bearbeitung, die dieses Foto bereits hatte, bleibt erhalten.`,
  choose: `Wählen Sie zuerst ein Foto.`,
  running: `Bereit zum Posten arbeitet noch. Warten Sie, bis es fertig ist.`,
  failed: (name: string) => `${name} konnte nicht zum Posten vorbereitet werden. Dafür wurde keine Datei gespeichert.`,
};
