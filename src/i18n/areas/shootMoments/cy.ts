import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => `${n} llun`;

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  region: `Dewis wedi gorffen`,
  title: `Mae gan bob llun benderfyniad.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Wedi’u marcio: ${flagged} · Wedi’u rhoi o’r neilltu: ${setAside}`,
  showFlagged: `Dangos fy lluniau wedi’u marcio`,
  showFlaggedHint: `Yn dangos dim ond eich lluniau wedi’u marcio, y rhai gorau yn ôl InFlight yn gyntaf. Nid oes dim arall yn newid.`,
  close: `Cau’r neges hon`,
};
