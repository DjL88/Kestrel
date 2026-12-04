/**
 * Where a V3 save went, for its Jobs receipt (desktop saving, D1). British English source; drafts for every full
 * language are in `savingDrafts.ts`. A receipt says "saved" only once a file was really written (apps) or handed to the
 * browser (web), and says where; when nothing was saved it says so plainly. The phone and tablet apps ask where each file
 * goes and are given no folder name back, so their receipts say "Saved where you chose".
 */

export const saving = {
  savedIn: "Saved in {place}",
  savedToDownloads: "Handed to your browser's downloads",
  savedWhereChosen: "Saved where you chose",
  savedNothing: "Nothing was saved.",
  savedShowFolder: "Show in folder",
  savedTipShowFolder: "Show the saved files in Finder or Explorer.",

  // Optional text summary saved beside the edited picture.
  editSummaryTitle: "Edit summary",
  editSummarySaved: "Saved",
  editSummaryFormats: "File types",
  editSummarySource: "Photo source",
  editSummaryRaw: "Developed RAW",
  editSummaryImage: "Image file",
  editSummaryUnknown: "Unknown",
  editSummaryPromise: "No generative edits. Original unchanged.",
  editSummaryChanges: "Adjustments",
  editSummaryTechnical: "Technical settings",
  editSummaryNone: "No adjustments listed.",
};
