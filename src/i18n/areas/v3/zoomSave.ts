/**
 * Words for full detail at 100% and for what a long job is doing (owner, 30 Nov: zoomed-in feathers looked like an
 * embedded JPEG under "Refining detail · 0%"). British English, the source for the drafts in `zoomSaveDrafts.ts`.
 * Honest by rule: the screen says when it shows the review picture enlarged, and how long full detail has been
 * developing (never a frozen 0%). Where saved files went is said by the saving words (#2071, `saving.ts`).
 */
export const zoomSave = {
  // Full detail under the photo
  detailWaitingEdit: "Full detail waits for the photo being edited",
  detailWaitingExport: "Full detail waits for a save to finish",
  detailWaiting: "Full detail is waiting its turn",
  detailDeveloping: "Developing full detail from the sensor · {seconds} s",
  detailStaging: "Preparing full detail · {seconds} s",
  detailFailed: "Full detail could not be made. Showing the review picture.",
  detailTimedOut: "Full detail took too long. Showing the review picture.",
  detailTryAgain: "Try again",
  screenEnlarged: "On screen: the {edge} px review picture, enlarged",
  screenFullDetail: "On screen: full detail",
  msgDetailFailed: "Full detail could not be made.",
  msgDetailTimedOut: "Full detail took too long to make.",

  // Jobs: what a long job is doing now
  jobWaitingDetail: "paused while you look closely",
  jobWaitingExport: "waiting for a save to finish",
  jobWaitingEdit: "waiting for the photo being edited",
  jobStepDeveloping: "developing {name}",
  jobStepEditing: "editing {name}",
  jobStepSaving: "saving {name}",
};
