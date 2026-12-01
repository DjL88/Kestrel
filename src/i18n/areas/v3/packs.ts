/**
 * InFlight V3 optional model packs (src/core/v3ModelPacks.ts): their plain names, the one-line consent shown on first use,
 * and what is said when a pack is off. British English source; drafts for every full language are in `packsDrafts.ts`.
 * {size} is the download size, already formatted ("95 MB").
 */
export const packs = {
  packLabelsName: "Subject labels",
  packBoxesName: "Second subject finder",
  packOutlineName: "Subject outline",
  packSpeciesName: "Species names",
  packEyesName: "Animal eyes",
  packLabelsConsent: "Download subject labels ({size}) so edits suit birds, aircraft and scenes? It stays on this device.",
  packBoxesConsent: "Download a second subject finder ({size}) to check what is in each photo? It stays on this device.",
  packOutlineConsent: "Download subject outline ({size}) for one-tap masks? It stays on this device.",
  packSpeciesConsent: "Download species names ({size}) for your best photos? Names are suggestions: check them before you share.",
  packEyesConsent: "Download animal eyes ({size}) so Zoom to eye lands on a mammal's eye? It stays on this device.",
  packConsentYes: "Download",
  packConsentNo: "Not now",
  packOff: "Using the built-in method instead.",
  /** How the edit's subject was found, when the subject outline pack drew it (beside subjectFocusBox and the others). */
  subjectOutlined: "Subject outlined by the subject outline pack",
  // The Settings section that lists the packs (src/v3/ui/PacksSection.tsx).
  packsHeading: "Models",
  packsIntro: "Each pack runs on this device only. With a pack off or missing, the built-in method does the job.",
  packReady: "Downloaded. Runs on this device.",
  /** A pack this copy of InFlight carries in its own files (the desktop installer): no download, nothing to remove. */
  packBuiltIn: "Built into InFlight. Runs on this device, with no download.",
  /** Shown before the download offer in Settings when this copy does not carry the pack (web, phones, a pack not yet in the installer). */
  packNotBuiltIn: "Not built into this copy of InFlight, so it is a separate download.",
  packDownloading: "Downloading… {value}%",
  packRemove: "Remove",
  packFailed: "The download did not finish. Nothing was changed.",
  /** Species names installed while some of its extra name lists (mammals, reptiles …) were not published yet. */
  packExtrasLater: "Some species lists are not available yet, so those animals are not named. Check again later.",
  packCheckAgain: "Check again",
};
