import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** US English: only the words that differ from British English. */
export const enUS: AreaTranslation<typeof source> = {
  reasonColourShift: "The edit would have changed the colors too much",
  didWarmth: "Corrected the color temperature",
  didVibrance: "Added a little color",
  didTint: "Took out a color cast",
  toolGrade: "Color grading",
  gradeHueTip: "The color of the tint, also said in words.",
  maskColourNoise: "Color noise",
};
