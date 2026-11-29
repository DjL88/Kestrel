import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Welsh. DRAFT: written without a native speaker's check. */
export const cy: AreaTranslation<typeof source> = {
  button: `Yn barod i'w bostio`,
  hint: `Mae'n golygu'r llun hwn, yn fframio pob fformat a diciwyd o gwmpas y gwrthrych ac yn eu cadw mewn un cam.`,
  start: (n: number) => plural(n, { one: `Yn paratoi ${n} llun i'w bostio.`, other: `Yn paratoi ${n} llun i'w bostio.` }),
  saved: (n: number) => plural(n, { one: `${n} llun wedi'i gadw ar gyfer Instagram.`, other: `${n} llun wedi'u cadw ar gyfer Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} fformat wedi'i fframio o gwmpas y gwrthrych.`, other: `${n} fformat wedi'u fframio o gwmpas y gwrthrych.` }),
  formatsCut: (names: string) => `Mae rhan o'r gwrthrych y tu allan i ${names}, felly gwiriwch y fframio yno.`,
  formatsKept: (n: number) => plural(n, { one: `Cadwodd ${n} y fframio oedd ganddo eisoes.`, other: `Cadwodd ${n} y fframio oedd ganddynt eisoes.` }),
  formatsMiddle: `Ni chafwyd gwrthrych clir, felly mae pob fformat a diciwyd yn dangos canol y llun.`,
  portrait: `Wedi'i fframio'n 4:5 o gwmpas y gwrthrych.`,
  square: `Wedi'i fframio'n sgwâr o gwmpas y gwrthrych.`,
  whole: `Mae'r llun cyfan yn cael ei gadw, gan y byddai ffrâm dynnach yn torri'r gwrthrych.`,
  noSubject: `Ni chafwyd gwrthrych clir, felly mae'r llun cyfan yn cael ei gadw.`,
  tooTall: `Mae'r llun yn dalach nag y mae Instagram yn ei ddangos, felly mae'r canol yn cael ei fframio'n 4:5.`,
  keptFrame: `Mae'r ffrâm Instagram oedd ganddo eisoes yn cael ei chadw.`,
  wide: `Mae'n lletach nag y mae Instagram yn ei ddangos, felly bydd Instagram yn torri'r ochrau.`,
  tall: `Mae'n dalach nag y mae Instagram yn ei ddangos, felly bydd Instagram yn torri'r top a'r gwaelod.`,
  autoApplied: `Golygiad awtomatig wedi'i roi.`,
  keptEdit: `Mae'r golygiad oedd gan y llun hwn eisoes yn cael ei gadw.`,
  choose: `Dewiswch lun yn gyntaf.`,
  running: `Mae Yn barod i'w bostio yn dal i weithio. Arhoswch iddo orffen.`,
  failed: (name: string) => `Nid oedd modd paratoi ${name} i'w bostio. Ni chadwyd ffeil ar ei gyfer.`,
};
