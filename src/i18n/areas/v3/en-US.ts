import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** US English: only the words that differ from British English. */
export const enUS: AreaTranslation<typeof source> = {
  maskPop: "Color Pop",
  maskPopHint: "Keep one color in this area and turn the rest black and white.",
  maskPopOff: "Off",
  maskPopMono: "Black and white only",
  maskWholePhoto: "Whole photo",
  reasonColourShift: "The edit would have changed the colors too much",
  didWarmth: "Corrected the color temperature",
  didVibrance: "Added a little color",
  didTint: "Took out a color cast",
  toolGrade: "Color grading",
  gradeHueTip: "The color of the tint, also said in words.",
  maskColourNoise: "Color noise",
  bulkPartColour: "Color",
  aboutIntro: "Credits and licenses for what InFlight is built with.",
  licencesHeading: "Licenses",
  licencesIntro: "Each model, library and data set keeps its own license. Their notices are here in full.",
  licenceCode: "Code license",
  licenceWeights: "Model license",
  licenceShowText: "Show license text",
  cmdAbout: "About, credits and licenses",
  // Share overlay placing (shareOverlay.ts)
  snapTip: "Snap to the center, thirds, safe edges and the other overlay. Hold Alt while dragging to place freely.",
  guideCentre: "Center",
  lineCentre: "Center",
};
