import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  button: `Klar för Instagram`,
  hint: `Redigerar den här bilden, beskär den och sparar den för Instagram i ett steg.`,
  start: (n: number) => plural(n, { one: `Gör ${n} bild klar för Instagram.`, other: `Gör ${n} bilder klara för Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} bild sparad för Instagram.`, other: `${n} bilder sparade för Instagram.` }),
  portrait: `Beskuren till 4:5 runt motivet.`,
  square: `Beskuren till kvadrat runt motivet.`,
  whole: `Hela bilden behålls, eftersom en snävare beskärning skulle skära i motivet.`,
  noSubject: `Inget tydligt motiv hittades, så hela bilden behålls.`,
  tooTall: `Bilden är högre än Instagram visar, så mitten beskärs till 4:5.`,
  keptFrame: `Instagram-beskärningen som den redan hade behålls.`,
  wide: `Den är bredare än Instagram visar, så Instagram skär bort sidorna.`,
  tall: `Den är högre än Instagram visar, så Instagram skär bort överkanten och underkanten.`,
  autoApplied: `Automatisk redigering tillämpad.`,
  keptEdit: `Redigeringen som bilden redan hade behålls.`,
  choose: `Välj en bild först.`,
  running: `Klar för Instagram arbetar fortfarande. Vänta tills det är klart.`,
  failed: (name: string) => `${name} kunde inte göras klar för Instagram. Ingen fil sparades för den.`,
};
