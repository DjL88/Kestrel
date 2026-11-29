import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  button: `Prêt pour Instagram`,
  hint: `Retouche cette photo, la cadre et l'enregistre pour Instagram en une seule étape.`,
  start: (n: number) => plural(n, { one: `Préparation de ${n} photo pour Instagram.`, other: `Préparation de ${n} photos pour Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} photo enregistrée pour Instagram.`, other: `${n} photos enregistrées pour Instagram.` }),
  portrait: `Cadrée en 4:5 autour du sujet.`,
  square: `Cadrée au carré autour du sujet.`,
  whole: `L'image entière est gardée, car un cadre plus serré couperait le sujet.`,
  noSubject: `Aucun sujet net n'a été trouvé, donc l'image entière est gardée.`,
  tooTall: `L'image est plus haute que ce qu'Instagram affiche, donc le milieu est cadré en 4:5.`,
  keptFrame: `Le cadrage Instagram qu'elle avait déjà est gardé.`,
  wide: `Elle est plus large que ce qu'Instagram affiche, donc Instagram coupera les côtés.`,
  tall: `Elle est plus haute que ce qu'Instagram affiche, donc Instagram coupera le haut et le bas.`,
  autoApplied: `Retouche Auto appliquée.`,
  keptEdit: `La retouche que cette photo avait déjà est gardée.`,
  choose: `Choisissez d'abord une photo.`,
  running: `Prêt pour Instagram travaille encore. Attendez qu'il ait fini.`,
  failed: (name: string) => `${name} n'a pas pu être préparée pour Instagram. Aucun fichier n'a été enregistré pour elle.`,
};
