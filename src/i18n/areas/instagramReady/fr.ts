import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  button: `Prêt pour Instagram`,
  hint: `Retouche cette photo, la cadre et l'enregistre pour Instagram en une seule étape.`,
  start: (n: number) => plural(n, { one: `Préparation de ${n} photo pour Instagram.`, other: `Préparation de ${n} photos pour Instagram.` }),
  portrait: `Cadrée en 4:5 autour du sujet.`,
  square: `Cadrée au carré autour du sujet.`,
  whole: `L'image entière est gardée, car un cadre plus serré couperait le sujet.`,
  noSubject: `Aucun sujet net n'a été trouvé, donc l'image entière est gardée.`,
  tooTall: `L'image est plus haute que ce qu'Instagram affiche, donc le milieu est cadré en 4:5.`,
  ownFrame: `Votre propre cadrage Instagram est gardé.`,
  wide: `Elle est plus large que ce qu'Instagram affiche, donc Instagram coupera les côtés.`,
  autoApplied: `Retouche Auto appliquée.`,
  ownEdit: `Votre propre retouche est gardée.`,
  choose: `Choisissez d'abord une photo.`,
  running: `Prêt pour Instagram travaille encore. Attendez qu'il ait fini.`,
  failed: (name: string) => `${name} n'a pas pu être préparée pour Instagram. Rien n'a été modifié.`,
};
