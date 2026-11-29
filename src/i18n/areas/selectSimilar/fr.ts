import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  tool: `Sélectionner une zone similaire`,
  about: `Sélectionne les pixels voisins de couleur et de luminosité proches de l'endroit touché. Ne trouve ni ne détoure le sujet.`,
  start: `Sélectionner une zone similaire`,
  reading: `Préparation de la photo…`,
  ready: `Touchez une zone de la photo. Les pixels voisins de couleur et de luminosité proches sont sélectionnés.`,
  removeHint: `En mode Retirer, ou avec Alt enfoncée, un toucher retire une zone.`,
  working: `Mise à jour de la sélection…`,
  scope: `Ce que vous touchez`,
  scopeObject: `Objet ou zone`,
  scopeBackground: `Ciel ou arrière-plan`,
  scopeNote: `Ciel ou arrière-plan suit les changements doux de couleur, comme un ciel. Sur un sujet, la sélection peut trop s'étendre.`,
  areas: (n: number) => `Zones sélectionnées : ${n}`,
  newArea: `Nouvelle zone`,
  tapLayer: `Touchez ici pour sélectionner une zone similaire`,
  keyboard: `Les flèches déplacent le pointeur. Entrée sélectionne à cet endroit ; Alt et Entrée retirent une zone.`,
  nothing: `Rien n'a été sélectionné à cet endroit. Essayez un autre point.`,
  spreads: (pct: number) => `Cette zone couvrait plus de ${pct} % de la photo, donc rien n'a été modifié. Pour un ciel ou un arrière-plan, choisissez Ciel ou arrière-plan.`,
  large: (pct: number) => `La sélection couvre environ ${pct} % de la photo. Vérifiez-la avant de retoucher.`,
  failed: `La sélection de zone similaire s'est arrêtée. Rien n'a été modifié.`,
  layerName: `Zone similaire`,
  layerNameOutside: `Hors de la zone similaire`,
  nextTap: (scope: string) => `Prochain toucher : ${scope}.`,
};
