import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  title: (name: string) => `Dewisiadau ar gyfer ${name}`,
  hint: `Daliwch eich bys ar lun i'w roi o'r neilltu neu i roi sêr iddo.`,
  stars: `Sêr`,
  noStars: `Dim sêr`,
  close: `Cau`,
};
