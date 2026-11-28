import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  title: (name: string) => `Roghainnean airson ${name}`,
  hint: `Cum do mheur air dealbh airson a chur an dàrna taobh no rionnagan a thoirt dha.`,
  stars: `Rionnagan`,
  noStars: `Gun rionnag`,
  close: `Dùin`,
};
