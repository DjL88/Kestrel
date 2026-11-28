import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  button: `Klar för Instagram`,
  hint: `Redigerar den här bilden, beskär den och sparar den för Instagram i ett steg.`,
  start: (n: number) => plural(n, { one: `Gör ${n} bild klar för Instagram.`, other: `Gör ${n} bilder klara för Instagram.` }),
  portrait: `Beskuren till 4:5 runt motivet.`,
  square: `Beskuren till kvadrat runt motivet.`,
  whole: `Hela bilden behålls, eftersom en snävare beskärning skulle skära i motivet.`,
  noSubject: `Inget tydligt motiv hittades, så hela bilden behålls.`,
  tooTall: `Bilden är högre än Instagram visar, så mitten beskärs till 4:5.`,
  ownFrame: `Din egen Instagram-beskärning behålls.`,
  wide: `Den är bredare än Instagram visar, så Instagram skär bort sidorna.`,
  autoApplied: `Automatisk redigering tillämpad.`,
  ownEdit: `Din egen redigering behålls.`,
  choose: `Välj en bild först.`,
  running: `Klar för Instagram arbetar fortfarande. Vänta tills det är klart.`,
  failed: (name: string) => `${name} kunde inte göras klar för Instagram. Inget ändrades.`,
};
