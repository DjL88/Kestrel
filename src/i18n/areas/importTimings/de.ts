import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  heading: `Importzeiten`,
  hint: `Wie lange jeder Schritt des letzten Imports auf diesem Gerät gedauert hat, zum Einfügen in einen Bericht. Fotos und Dateinamen sind nicht enthalten.`,
  none: `Seit dem Öffnen der App wurde nichts importiert.`,
  running: (n: number) => plural(n, { one: `Ein Import von ${n} Foto läuft noch. Wenn Sie jetzt kopieren, erhalten Sie die bisherigen Zeiten.`, other: `Ein Import von ${n} Fotos läuft noch. Wenn Sie jetzt kopieren, erhalten Sie die bisherigen Zeiten.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Letzter Import: ${n} Foto in ${seconds} Sekunden hinzugefügt.`, other: `Letzter Import: ${n} Fotos in ${seconds} Sekunden hinzugefügt.` }),
  copy: `Importzeiten kopieren`,
  copied: `Importzeiten kopiert.`,
  copyFailed: `Kopieren nicht möglich. Markieren Sie die Zeiten unten und kopieren Sie sie.`,
};
