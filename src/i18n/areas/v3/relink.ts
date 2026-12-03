/**
 * InFlight V3: reopening a project reads its photos from where they were (a path on the desktop app, or the files a
 * browser kept); the ones not there are listed with Find moved photos, which looks in a folder the person chooses and
 * asks before attaching anything it is not sure of. A browser that must be allowed again first is said plainly.
 * British English source; drafts for every full language are in `relinkDrafts.ts`.
 */
export const relink = {
  relinkHeading: "Not found",
  relinkLead: "These photos are not where they were. Your choices for them are kept. Find moved photos looks in a folder you choose for files with the same name and size.",
  relinkLeadDropped: "These photos were dropped in, so InFlight does not know which folder they are in. Choose the folder once and it is remembered. Your choices for them are kept.",
  msgReopenChoose: "{name}: choose the folder its photos are in. It is remembered from now on, and your choices come back.",
  relinkNotFound: "Not found",
  relinkButton: "Find moved photos…",
  relinkChooseFolder: "Choose a folder to look in",
  relinkHide: "Hide",
  relinkAskTime: "{name}: a file with the same name and size is here, but its date is different. Is it this photo?",
  relinkAskSeveral: "{name}: more than one file has the same name and size. Choose the right one, or skip.",
  relinkUseThis: "Use this file",
  relinkSkip: "Skip",
  msgRelinked: "Relinked: {count}.",
  msgRelinkNotSaved: "Photo locations could not be saved. You may need to find them again.",
  msgRelinkNone: "No file there has the same name and size.",
  msgReopenMissing: "{name}: {count} not found where they were. Find them on Add, or carry on without them.",
  msgReopenDropped: "{count} photos dropped in earlier could not be remembered. Add them again to see them.",
  msgAddFailed: "Those photos could not be added. Try again, or choose a smaller folder.",
  msgAddUnreadable: "Could not read these files. Check they are available, then try again: {names}",
  accessHeading: "Allow reading these photos again",
  accessLead: "Your browser asks once before InFlight reads this project's photos again. They stay where they are. Nothing is uploaded.",
  accessAllow: "Allow",
  msgReopenAllow: "{name}: your browser needs your permission to read its photos again. Press Allow on Add.",
  msgAccessRefused: "The browser did not allow it. Choose the folder again with Find moved photos.",
};
