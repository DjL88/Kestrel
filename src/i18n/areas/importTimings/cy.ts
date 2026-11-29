import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  heading: `Amseroedd mewnforio`,
  hint: `Pa mor hir y cymerodd pob cam o'r mewnforio diwethaf ar y ddyfais hon, i'w gludo i adroddiad. Does dim lluniau nac enwau ffeiliau wedi'u cynnwys.`,
  none: `Does dim wedi'i fewnforio ers agor yr ap.`,
  running: (n: number) => plural(n, { one: `Mae mewnforio ${n} llun yn dal i redeg. Mae copïo nawr yn rhoi'r amseroedd hyd yma.`, other: `Mae mewnforio ${n} llun yn dal i redeg. Mae copïo nawr yn rhoi'r amseroedd hyd yma.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Mewnforio diwethaf: ${n} llun wedi'i ychwanegu mewn ${seconds} eiliad.`, other: `Mewnforio diwethaf: ${n} llun wedi'u hychwanegu mewn ${seconds} eiliad.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Cafodd y mewnforio diwethaf ei atal: ${n} llun wedi'i ychwanegu mewn ${seconds} eiliad.`, other: `Cafodd y mewnforio diwethaf ei atal: ${n} llun wedi'u hychwanegu mewn ${seconds} eiliad.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Roedd problemau gyda'r mewnforio diwethaf: ${n} llun wedi'i ychwanegu mewn ${seconds} eiliad. Doedd dim modd ychwanegu rhai lluniau.`, other: `Roedd problemau gyda'r mewnforio diwethaf: ${n} llun wedi'u hychwanegu mewn ${seconds} eiliad. Doedd dim modd ychwanegu rhai lluniau.` }),
  copy: `Copïo amseroedd mewnforio`,
  copied: `Amseroedd mewnforio wedi'u copïo.`,
  copyFailed: `Methu copïo. Dewiswch yr amseroedd isod a'u copïo.`,
};
