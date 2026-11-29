import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  button: `Tilbúin fyrir Instagram`,
  hint: `Vinnur þessa mynd, sker hana og vistar hana fyrir Instagram í einu skrefi.`,
  start: (n: number) => plural(n, { one: `Geri ${n} mynd tilbúna fyrir Instagram.`, other: `Geri ${n} myndir tilbúnar fyrir Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} mynd vistuð fyrir Instagram.`, other: `${n} myndir vistaðar fyrir Instagram.` }),
  portrait: `Skorin í 4:5 utan um myndefnið.`,
  square: `Skorin í ferning utan um myndefnið.`,
  whole: `Öll myndin er látin halda sér, því þrengri skurður myndi skera í myndefnið.`,
  noSubject: `Ekkert skýrt myndefni fannst, svo öll myndin er látin halda sér.`,
  tooTall: `Myndin er hærri en Instagram sýnir, svo miðjan er skorin í 4:5.`,
  keptFrame: `Instagram-skurðurinn sem hún hafði fyrir er látinn halda sér.`,
  wide: `Hún er breiðari en Instagram sýnir, svo Instagram sker af hliðunum.`,
  tall: `Hún er hærri en Instagram sýnir, svo Instagram sker ofan og neðan af henni.`,
  autoApplied: `Sjálfvirk vinnsla notuð.`,
  keptEdit: `Vinnslan sem myndin hafði fyrir er látin halda sér.`,
  choose: `Veldu fyrst mynd.`,
  running: `Tilbúin fyrir Instagram er enn að vinna. Bíddu þar til því lýkur.`,
  failed: (name: string) => `Ekki tókst að gera ${name} tilbúna fyrir Instagram. Engin skrá var vistuð fyrir hana.`,
};
