/**
 * What Zoom to eye (Edit's E) says it did, in British English, the source for the drafts in `zoomEyeDrafts.ts`.
 * The owner's rule (30 Nov 2026): "If no eye is detected, fall back to subject, then center." So each message starts
 * with one of three labels ("Eye", "No eye found", "No eye or subject found") or an honest variant that ends in the same
 * three steps (a possible eye to check, an eye not looked for, a subject still being looked for). {percent} is the true
 * zoom shown, never above 100. It only moves the view: nothing here says an eye is sharp.
 */
export const zoomEye = {
  msgEyeLikely: "Eye: {percent}%, centred on a likely eye. Focus is not checked.",
  msgEyePossible: "Possible eye: {percent}%, centred on it. Check it; focus is not checked.",
  msgEyeNoneSubject: "No eye found: {percent}%, centred on the subject.",
  msgEyeUnlookedSubject: "No eye looked for: {percent}%, centred on the subject.",
  msgEyeNoneCentre: "No eye or subject found: {percent}%, at the centre.",
  msgEyeStillCentre: "Still looking for the subject: {percent}%, at the centre.",
  msgEyeUnlookedCentre: "Subject not looked for: {percent}%, at the centre.",
  // Added when full detail cannot be made: the zoom stops where the working copy still has a pixel for each screen pixel.
  msgEyeCapped: "Full detail cannot be made, so the zoom stops at {percent}%, the most the working copy holds.",
};
