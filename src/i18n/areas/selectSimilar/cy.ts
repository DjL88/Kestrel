import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  tool: `Dewis ardal debyg`,
  about: `Yn dewis picseli cyfagos o liw a disgleirdeb tebyg i'r man rydych chi'n ei dapio. Nid yw'n dod o hyd i'r gwrthrych nac yn ei amlinellu.`,
  start: `Dewis ardal debyg`,
  reading: `Yn paratoi'r llun…`,
  ready: `Tapiwch ardal ar y llun. Mae picseli cyfagos o liw a disgleirdeb tebyg yn cael eu dewis.`,
  removeHint: `Yn y modd Tynnu, neu gydag Alt wedi'i ddal, mae tap yn tynnu ardal i ffwrdd.`,
  working: `Yn diweddaru'r dewis…`,
  scope: `Beth rydych chi'n ei dapio`,
  scopeObject: `Gwrthrych neu ddarn`,
  scopeBackground: `Awyr neu gefndir`,
  scopeNote: `Mae Awyr neu gefndir yn dilyn newidiadau lliw graddol, fel awyr. Ar wrthrych gall ledu'n rhy bell.`,
  areas: (n: number) => `Ardaloedd wedi'u dewis: ${n}`,
  newArea: `Ardal newydd`,
  tapLayer: `Tapiwch yma i ddewis ardal debyg`,
  keyboard: `Mae'r bysellau saeth yn symud y pwyntydd. Mae Enter yn dewis yno; mae Alt ac Enter yn tynnu ardal i ffwrdd.`,
  nothing: `Ni ddewiswyd dim yno. Rhowch gynnig ar fan arall.`,
  spreads: (pct: number) => `Roedd yr ardal honno'n ymestyn dros fwy na ${pct}% o'r llun, felly ni newidiwyd dim. Ar gyfer awyr neu gefndir, dewiswch Awyr neu gefndir.`,
  large: (pct: number) => `Mae'r dewis yn cwmpasu tua ${pct}% o'r llun. Gwiriwch ef cyn golygu.`,
  failed: `Daeth Dewis ardal debyg i ben. Ni newidiwyd dim.`,
  layerName: `Ardal debyg`,
  layerNameOutside: `Y tu allan i'r ardal debyg`,
  nextTap: (scope: string) => `Y tap nesaf: ${scope}.`,
};
