/**
 * Zoom to eye with the animal eyes pack (owner, 1 Dec 2026): the eye the pack found inside the subject, else the camera's
 * focus area, else the middle of the picture or crop. The words always say which one was used, and why there was no eye.
 * A "why" sentence and a "where" sentence are shown together ("{why} {where}"), so each stands on its own.
 * British English source; drafts for every full language are in `eyeModelDrafts.ts`.
 */
export const eyeModel = {
  zoomModelEye: "100%, centred on an eye found by the animal eyes pack. Focus is not checked.",
  zoomWhyNoEye: "No eye found with confidence.",
  zoomWhyBird: "The animal eyes pack does not cover birds.",
  zoomWhyNotMammal: "The animal eyes pack covers mammals only.",
  zoomWhyNoPack: "The animal eyes pack is not on this device.",
  zoomWhyNoSubject: "No subject box to look in.",
  zoomOnFocus: "100%, centred on the camera's focus area.",
  zoomOnMiddle: "100%, centred on the middle of the picture.",
  zoomOnCropMiddle: "100%, centred on the middle of the crop.",
  zoomOnSubject: "100%, centred on the subject.",
  // What the Zoom button says it will do for this photo (owner, 2 Dec 2026): "Zoom to eye" only once an eye is known.
  zoomToFocus: "Zoom to focus",
  zoomToSubject: "Zoom to subject",
  zoomToCentre: "Zoom to centre",
};
