import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} photo`, other: `${n} photos` });

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  region: `Tri terminé`,
  title: `Chaque photo a une décision.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Marquées : ${flagged} · Mises de côté : ${setAside}`,
  showFlagged: `Voir mes photos marquées`,
  showFlaggedHint: `Retire les autres filtres et affiche seulement vos photos marquées : les meilleures d’abord si InFlight les a classées, sinon les mieux notées.`,
  close: `Fermer ce message`,
};
