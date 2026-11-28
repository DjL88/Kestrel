import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  button: `Bereit für Instagram`,
  hint: `Bearbeitet dieses Foto, setzt den Ausschnitt und speichert es in einem Schritt für Instagram.`,
  start: (n: number) => plural(n, { one: `${n} Foto wird für Instagram vorbereitet.`, other: `${n} Fotos werden für Instagram vorbereitet.` }),
  portrait: `Im Format 4:5 um das Motiv zugeschnitten.`,
  square: `Quadratisch um das Motiv zugeschnitten.`,
  whole: `Das ganze Bild bleibt erhalten, weil ein engerer Ausschnitt das Motiv anschneiden würde.`,
  noSubject: `Es wurde kein klares Motiv gefunden, daher bleibt das ganze Bild erhalten.`,
  tooTall: `Das Bild ist höher, als Instagram zeigt, daher wird die Mitte im Format 4:5 zugeschnitten.`,
  ownFrame: `Ihr eigener Instagram-Ausschnitt bleibt erhalten.`,
  wide: `Es ist breiter, als Instagram zeigt, daher schneidet Instagram die Seiten ab.`,
  autoApplied: `Auto-Bearbeitung angewendet.`,
  ownEdit: `Ihre eigene Bearbeitung bleibt erhalten.`,
  choose: `Wählen Sie zuerst ein Foto.`,
  running: `Bereit für Instagram arbeitet noch. Warten Sie, bis es fertig ist.`,
  failed: (name: string) => `${name} konnte nicht für Instagram vorbereitet werden. Nichts wurde geändert.`,
};
