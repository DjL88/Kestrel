import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Swedish. DRAFT: written without a native speaker's check. */
export const sv: AreaTranslation<typeof source> = {
  button: `Klar att publicera`,
  hint: `Redigerar den här bilden, beskär varje förbockat format runt motivet och sparar dem i ett steg.`,
  start: (n: number) => plural(n, { one: `Gör ${n} bild klar att publicera.`, other: `Gör ${n} bilder klara att publicera.` }),
  saved: (n: number) => plural(n, { one: `${n} bild sparad för Instagram.`, other: `${n} bilder sparade för Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} format beskuret runt motivet.`, other: `${n} format beskurna runt motivet.` }),
  formatsCut: (names: string) => `En del av motivet hamnar utanför ${names}, så kontrollera beskärningen där.`,
  formatsKept: (n: number) => plural(n, { one: `${n} behöll beskärningen det redan hade.`, other: `${n} behöll beskärningen de redan hade.` }),
  formatsMiddle: `Inget tydligt motiv hittades, så varje förbockat format visar mitten av bilden.`,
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
  running: `Klar att publicera arbetar fortfarande. Vänta tills det är klart.`,
  failed: (name: string) => `${name} kunde inte göras klar att publicera. Ingen fil sparades för den.`,
};
