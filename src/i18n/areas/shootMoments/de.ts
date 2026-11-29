import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} Foto`, other: `${n} Fotos` });

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  region: `Aussortieren fertig`,
  title: `Jedes Foto hat eine Entscheidung.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Markiert: ${flagged} · Beiseitegelegt: ${setAside}`,
  showFlagged: `Meine markierten Fotos zeigen`,
  showFlaggedHint: `Zeigt nur Ihre markierten Fotos, die von InFlight am besten eingestuften zuerst. Sonst ändert sich nichts.`,
  close: `Diesen Hinweis schließen`,
};
