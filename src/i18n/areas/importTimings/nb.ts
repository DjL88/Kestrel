import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Norwegian Bokmål. DRAFT: written without a native speaker's check. */
export const nb: AreaTranslation<typeof source> = {
  heading: `Importtider`,
  hint: `Hvor lang tid hvert trinn i den siste importen tok på denne enheten, til å lime inn i en rapport. Bilder og filnavn er ikke med.`,
  none: `Ingenting er importert siden appen ble åpnet.`,
  running: (n: number) => plural(n, { one: `En import av ${n} bilde pågår fortsatt. Kopierer du nå, får du tidene så langt.`, other: `En import av ${n} bilder pågår fortsatt. Kopierer du nå, får du tidene så langt.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Siste import: ${n} bilde lagt til på ${seconds} sekunder.`, other: `Siste import: ${n} bilder lagt til på ${seconds} sekunder.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Siste import ble stoppet: ${n} bilde lagt til på ${seconds} sekunder.`, other: `Siste import ble stoppet: ${n} bilder lagt til på ${seconds} sekunder.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Siste import hadde problemer: ${n} bilde lagt til på ${seconds} sekunder. Noen bilder kunne ikke legges til.`, other: `Siste import hadde problemer: ${n} bilder lagt til på ${seconds} sekunder. Noen bilder kunne ikke legges til.` }),
  copy: `Kopier importtider`,
  copied: `Importtider kopiert.`,
  copyFailed: `Kunne ikke kopiere. Merk tidene nedenfor og kopier dem.`,
};
