import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  tool: `Ähnlichen Bereich auswählen`,
  about: `Wählt angrenzende Pixel mit ähnlicher Farbe und Helligkeit wie die getippte Stelle aus. Das Motiv wird dabei nicht erkannt oder umrandet.`,
  start: `Ähnlichen Bereich auswählen`,
  reading: `Das Foto wird vorbereitet…`,
  ready: `Tippen Sie auf einen Bereich im Foto. Angrenzende Pixel mit ähnlicher Farbe und Helligkeit werden ausgewählt.`,
  removeHint: `Im Modus Entfernen oder mit gedrückter Alt-Taste nimmt ein Tippen einen Bereich weg.`,
  working: `Die Auswahl wird aktualisiert…`,
  scope: `Was Sie antippen`,
  scopeObject: `Objekt oder Fläche`,
  scopeBackground: `Himmel oder Hintergrund`,
  scopeNote: `Himmel oder Hintergrund folgt sanften Farbverläufen, etwa am Himmel. Auf einem Motiv kann die Auswahl zu weit wachsen.`,
  areas: (n: number) => `Ausgewählte Bereiche: ${n}`,
  newArea: `Neuer Bereich`,
  tapLayer: `Hier tippen, um einen ähnlichen Bereich auszuwählen`,
  keyboard: `Die Pfeiltasten bewegen den Zeiger. Eingabe wählt dort aus; Alt und Eingabe nehmen einen Bereich weg.`,
  nothing: `Dort wurde nichts ausgewählt. Versuchen Sie eine andere Stelle.`,
  spreads: (pct: number) => `Dieser Bereich reichte über mehr als ${pct} % des Fotos, daher wurde nichts geändert. Für Himmel oder Hintergrund wählen Sie Himmel oder Hintergrund.`,
  large: (pct: number) => `Die Auswahl deckt etwa ${pct} % des Fotos ab. Prüfen Sie sie vor dem Bearbeiten.`,
  failed: `Ähnlichen Bereich auswählen wurde beendet. Nichts wurde geändert.`,
  layerName: `Ähnlicher Bereich`,
  layerNameOutside: `Außerhalb des ähnlichen Bereichs`,
  nextTap: (scope: string) => `Nächstes Antippen: ${scope}.`,
};
