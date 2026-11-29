import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

const photos = (n: number) => plural(n, { one: `${n} dealbh`, two: `${n} dhealbh`, few: `${n} dealbhan`, other: `${n} dealbh` });

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  region: `Taghadh deiseil`,
  title: `Tha co-dhùnadh aig gach dealbh.`,
  counts: (decided: number, flagged: number, setAside: number) => `${photos(decided)} · Le comharra: ${flagged} · Air an cur an dàrna taobh: ${setAside}`,
  showFlagged: `Seall na dealbhan agam le comharra`,
  showFlaggedHint: `Glanaidh e criathragan eile is seallaidh e dealbhan le comharra: an fheadhainn as fheàrr an toiseach ma rangaich InFlight iad, no rionnagan as àirde.`,
  close: `Dùin an teachdaireachd seo`,
};
