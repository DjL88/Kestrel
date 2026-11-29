import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} foto`, other: `${n} foton` });

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  region: `Gallringen klar`,
  title: `Varje foto har ett beslut.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Flaggade: ${flagged} · Lagda åt sidan: ${setAside}`,
  showFlagged: `Visa mina flaggade foton`,
  showFlaggedHint: `Rensar de andra filtren och visar bara dina flaggade foton: bäst först där InFlight har rankat dem, annars högst betygsatta först.`,
  close: `Stäng det här meddelandet`,
};
