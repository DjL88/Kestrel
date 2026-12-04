/**
 * Edit panel information architecture (owner, 4 Dec 2026): the fifth tab is "Tools" (was "More"), opens on its list, and
 * starts with a "This photo" group that holds Decide, Copy edit, Paste edit and Reset to original. British English;
 * drafts in `menusEditPanelDrafts.ts`.
 */
export const menusEditPanel = {
  tabTools: "Tools",
  toolsListTitle: "Tools",
  toolsBackToTools: "Tools",
  toolsBackToToolsLabel: "Back to Tools",
  toolsThisPhoto: "This photo",
  toolsThisPhotoHint: "Your decision on this photo and its edit.",
  toolsResetOriginal: "Reset to original",
  toolsResetAsk: "Reset this photo to the original? You can undo it.",
  toolsResetYes: "Reset",
  toolsResetCancel: "Cancel",
  toolsResetNotYet: "Not ready to reset yet",
  toolsPasteNone: "Copy an edit first",
  toolsResetDone: "Photo reset to the original.",
  autoSectionDid: "What Auto did",
  autoSectionSubject: "Subject",
  autoSectionLearning: "Learning",
} as const;
