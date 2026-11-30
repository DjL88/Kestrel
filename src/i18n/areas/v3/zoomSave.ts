/**
 * Words for full detail at 100% and for where saved files went (owner, 30 Nov: zoomed-in feathers looked like an
 * embedded JPEG, and "I have no idea where it saved to"). British English, the source for the drafts in
 * `zoomSaveDrafts.ts`. Honest by rule: the screen says when it shows the review picture enlarged, how long full detail
 * has been developing (never a frozen 0%), and the folder a file went to, or that the browser chose it.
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

  // Where saved files went
  savedToFolderOne: "Saved 1 file to {folder}",
  savedToFolder: "Saved {count} files to {folder}",
  savedToBrowserOne: "Saved 1 file to your browser's Downloads",
  savedToBrowser: "Saved {count} files to your browser's Downloads",
  savedToDownloadsOne: "Saved 1 file to your Downloads folder",
  savedToDownloads: "Saved {count} files to your Downloads folder",
  savedBrowserHint: "To find it, open your browser's downloads list (Ctrl+J, or Option+Command+L on a Mac).",
  savedNothing: "No file was saved.",
  saveShowInFolder: "Show in folder",
  saveOpenFile: "Open",
  saveOpenFailed: "It could not be opened from here. The file is in {folder}.",
  saveInJobsWhere: "Saving {count} in Jobs. When it finishes, its receipt says where the file went.",
  saveChooseFolder: "Choose where to save",
  saveNoFolder: "Not saved: no folder was chosen.",
  saveFolderFailed: "That folder could not be used. Nothing was saved.",
  msgSaveFailed: "The file could not be written to that folder.",
  msgSaveNameTaken: "Every name for this file is already taken in that folder.",
  shareJobNameOne: "Share · 1 photo",
  receiptCouldNotSave: "Could not be saved",
};
