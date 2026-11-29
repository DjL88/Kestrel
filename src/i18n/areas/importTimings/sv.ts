import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  heading: `Importtider`,
  hint: `Hur lång tid varje steg i den senaste importen tog på den här enheten, att klistra in i en rapport. Foton och filnamn ingår inte.`,
  none: `Inget har importerats sedan appen öppnades.`,
  running: (n: number) => plural(n, { one: `En import av ${n} foto pågår fortfarande. Kopierar du nu får du tiderna hittills.`, other: `En import av ${n} foton pågår fortfarande. Kopierar du nu får du tiderna hittills.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Senaste import: ${n} foto tillagt på ${seconds} sekunder.`, other: `Senaste import: ${n} foton tillagda på ${seconds} sekunder.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Senaste import stoppades: ${n} foto tillagt på ${seconds} sekunder.`, other: `Senaste import stoppades: ${n} foton tillagda på ${seconds} sekunder.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Senaste import hade problem: ${n} foto tillagt på ${seconds} sekunder. Vissa foton kunde inte läggas till.`, other: `Senaste import hade problem: ${n} foton tillagda på ${seconds} sekunder. Vissa foton kunde inte läggas till.` }),
  copy: `Kopiera importtider`,
  copied: `Importtider kopierade.`,
  copyFailed: `Det gick inte att kopiera. Markera tiderna nedan och kopiera dem.`,
};
