/**
 * InFlight V3 on the desktop app: reopening a project reads its photos from where they were; the ones not there are
 * listed with Relink, which looks in a folder the person chooses and asks before attaching anything it is not sure of.
 * British English source; drafts for every full language are in `relinkDrafts.ts`.
 */
export const relink = {
  relinkHeading: "Not found",
  relinkLead: "These photos are not where they were. Your choices for them are kept. Relink looks in a folder you choose for files with the same name and size.",
  relinkNotFound: "Not found",
  relinkButton: "Relink…",
  relinkChooseFolder: "Choose a folder to look in",
  relinkHide: "Hide",
  relinkAskTime: "{name}: a file with the same name and size is here, but its date is different. Is it this photo?",
  relinkAskSeveral: "{name}: more than one file has the same name and size. Choose the right one, or skip.",
  relinkUseThis: "Use this file",
  relinkSkip: "Skip",
  msgRelinked: "Relinked: {count}.",
  msgRelinkNone: "No file there has the same name and size.",
  msgReopenMissing: "{name}: {count} not found where they were. Relink them on Add, or carry on without them.",
  msgReopenDropped: "{count} photos dropped in earlier could not be remembered. Add them again to see them.",
  msgAddFailed: "Those photos could not be added. Try again, or choose a smaller folder.",
};
