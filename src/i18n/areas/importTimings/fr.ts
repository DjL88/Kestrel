import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  heading: `Durées d'importation`,
  hint: `Le temps pris par chaque étape de la dernière importation sur cet appareil, à coller dans un rapport. Aucune photo ni aucun nom de fichier n'est inclus.`,
  none: `Rien n'a été importé depuis l'ouverture de l'application.`,
  running: (n: number) => plural(n, { one: `Une importation de ${n} photo est encore en cours. Copier maintenant donne les durées obtenues jusqu'ici.`, other: `Une importation de ${n} photos est encore en cours. Copier maintenant donne les durées obtenues jusqu'ici.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Dernière importation : ${n} photo ajoutée en ${seconds} secondes.`, other: `Dernière importation : ${n} photos ajoutées en ${seconds} secondes.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Dernière importation arrêtée : ${n} photo ajoutée en ${seconds} secondes.`, other: `Dernière importation arrêtée : ${n} photos ajoutées en ${seconds} secondes.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Dernière importation avec des problèmes : ${n} photo ajoutée en ${seconds} secondes. Certaines photos n'ont pas pu être ajoutées.`, other: `Dernière importation avec des problèmes : ${n} photos ajoutées en ${seconds} secondes. Certaines photos n'ont pas pu être ajoutées.` }),
  copy: `Copier les durées d'importation`,
  copied: `Durées d'importation copiées.`,
  copyFailed: `Copie impossible. Sélectionnez les durées ci-dessous et copiez-les.`,
};
