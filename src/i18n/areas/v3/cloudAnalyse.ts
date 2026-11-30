/**
 * Opt-in cloud analysis of the subject models (src/providers/cloudAnalyse.ts): the confirmation in Settings › Cloud
 * processing, and where a photo's models ran (Edit's "What it did"). British English source; drafts for every full
 * language are in `cloudAnalyseDrafts.ts`. {host} is the service's address as the person typed it.
 */
export const cloudAnalyse = {
  analyseStart: "Analyse photos in the cloud…",
  analyseConfirm: "Send the small preview of each photo (at most 1024 pixels, never the original) to {host}, so subjects, labels and outlines are found faster? Only the results come back, and the service keeps nothing. It is used only when estimated faster, and only for models switched on in Models.",
  analyseYes: "Analyse in the cloud",
  analyseOn: "Analysing in the cloud for this window, when that is faster.",
  analyseStop: "Stop analysing in the cloud",
  analysedCloud: "Analysed in the cloud",
  analysedDevice: "Analysed on this device",
  analysedBoth: "Analysed partly in the cloud, partly on this device",
};
