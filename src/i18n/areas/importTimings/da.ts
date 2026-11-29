import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  heading: `Importtider`,
  hint: `Hvor lang tid hvert trin i den seneste import tog på denne enhed, til at indsætte i en rapport. Fotos og filnavne er ikke med.`,
  none: `Der er ikke importeret noget, siden appen blev åbnet.`,
  running: (n: number) => plural(n, { one: `En import af ${n} foto kører stadig. Kopierer du nu, får du tiderne indtil videre.`, other: `En import af ${n} fotos kører stadig. Kopierer du nu, får du tiderne indtil videre.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Seneste import: ${n} foto tilføjet på ${seconds} sekunder.`, other: `Seneste import: ${n} fotos tilføjet på ${seconds} sekunder.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Seneste import blev stoppet: ${n} foto tilføjet på ${seconds} sekunder.`, other: `Seneste import blev stoppet: ${n} fotos tilføjet på ${seconds} sekunder.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Seneste import havde problemer: ${n} foto tilføjet på ${seconds} sekunder. Nogle fotos kunne ikke tilføjes.`, other: `Seneste import havde problemer: ${n} fotos tilføjet på ${seconds} sekunder. Nogle fotos kunne ikke tilføjes.` }),
  copy: `Kopiér importtider`,
  copied: `Importtider kopieret.`,
  copyFailed: `Kunne ikke kopiere. Markér tiderne nedenfor, og kopiér dem.`,
};
