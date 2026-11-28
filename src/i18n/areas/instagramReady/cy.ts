import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  button: `Yn barod i Instagram`,
  hint: `Mae'n golygu'r llun hwn, yn ei fframio ac yn ei gadw ar gyfer Instagram mewn un cam.`,
  start: (n: number) => plural(n, { one: `Yn paratoi ${n} llun ar gyfer Instagram.`, other: `Yn paratoi ${n} llun ar gyfer Instagram.` }),
  portrait: `Wedi'i fframio'n 4:5 o gwmpas y gwrthrych.`,
  square: `Wedi'i fframio'n sgwâr o gwmpas y gwrthrych.`,
  whole: `Mae'r llun cyfan yn cael ei gadw, gan y byddai ffrâm dynnach yn torri'r gwrthrych.`,
  noSubject: `Ni chafwyd gwrthrych clir, felly mae'r llun cyfan yn cael ei gadw.`,
  tooTall: `Mae'r llun yn dalach nag y mae Instagram yn ei ddangos, felly mae'r canol yn cael ei fframio'n 4:5.`,
  ownFrame: `Mae eich ffrâm Instagram eich hun yn cael ei chadw.`,
  wide: `Mae'n lletach nag y mae Instagram yn ei ddangos, felly bydd Instagram yn torri'r ochrau.`,
  autoApplied: `Golygiad awtomatig wedi'i roi.`,
  ownEdit: `Mae eich golygiad eich hun yn cael ei gadw.`,
  choose: `Dewiswch lun yn gyntaf.`,
  running: `Mae Yn barod i Instagram yn dal i weithio. Arhoswch iddo orffen.`,
  failed: (name: string) => `Nid oedd modd paratoi ${name} ar gyfer Instagram. Ni newidiwyd dim.`,
};
