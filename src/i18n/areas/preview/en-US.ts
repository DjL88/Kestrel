import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** US English: only the words that differ from British English. */
export const enUS: AreaTranslation<typeof source> = {
  onImageAdviceDesc: "Hatches clipped highlights and shadows, marks the camera's focus point and shows a Color Sense badge on the photo. It only draws and changes no edits.",
  brandKitsDesc: "Puts a saved logo, colors and text style on an export in one step. Kept on this device.",
  selectSimilarDesc: "Adds Select similar area to Masks. A tap selects touching pixels of similar color and brightness. It does not find the subject.",
};
