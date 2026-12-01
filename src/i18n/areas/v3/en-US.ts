import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** US English: only the words that differ from British English. */
export const enUS: AreaTranslation<typeof source> = {
  reasonColourShift: "The edit would have changed the colors too much",
  didWarmth: "Corrected the color temperature",
  didVibrance: "Added a little color",
  didTint: "Took out a color cast",
  bulkPartColour: "Color",
  aboutIntro: "Credits and licenses for what InFlight is built with.",
  licencesHeading: "Licenses",
  licencesIntro: "Each model, library and data set keeps its own license. Their notices are here in full.",
  licenceCode: "Code license",
  licenceWeights: "Model license",
  licenceShowText: "Show license text",
  cmdAbout: "About, credits and licenses",
  planCreditsWhat: "A credit is one light cloud task, such as analyzing one photo. Saving a full-size photo uses 5 to 10.",
};
