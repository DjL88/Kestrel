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
  // The row under the photo says these short words, ahead of everything else and never cut; the long words above are
  // their tooltip (2 Dec: "Full detail t…" was all the owner could read).
  detailNotFull: "Not full detail: enlarged preview",
  detailNotFullYet: "Not full detail yet: enlarged preview",
  detailShortMaking: "Making full detail · {seconds} s",
  detailShortWaiting: "Full detail waiting its turn",
  screenEnlarged: "On screen: the {edge} px review picture, enlarged ×{times}",
  screenFullDetail: "On screen: full detail",
  // Owner, 1 Dec (Z5 II NEFs): "it says full detail but it still doesn't look it". Say what is on screen: the camera's
  // preview or the sensor, and how many screen pixels each picture pixel takes (100% on a 150% screen is ×1.5).
  screenPreviewEnlarged: "On screen: the camera's {edge} px preview, enlarged ×{times}",
  screenSensorDetail: "On screen: sensor detail",
  screenSensorDetailScaled: "On screen: sensor detail, each pixel shown ×{times} by this screen",
  screenFullDetailScaled: "On screen: full detail, each pixel shown ×{times} by this screen",
  sourcePreviewForNow: "Camera preview until the RAW is developed",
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
