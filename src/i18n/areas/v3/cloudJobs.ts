/**
 * Opt-in cloud processing for Share saves (services/processing/): the Settings switch, the per-save confirmation and
 * where each photo ran in Jobs. British English source; drafts for every full language are in `cloudJobsDrafts.ts`.
 * The consent wording and estimates themselves come from src/core/processingTarget.ts.
 */
export const cloudJobs = {
  cloudHeading: "Cloud processing",
  cloudSwitch: "Use cloud processing for saves",
  cloudOffNote: "Off: everything runs on this device. Nothing is sent unless this is on and you confirm the save.",
  cloudAddress: "Service address",
  cloudToken: "Access token",
  cloudTokenNote: "Kept for this window only, never in the address.",
  cloudCheck: "Check service",
  cloudReady: "Service ready: {count} photos at once",
  cloudNoAnswer: "The service did not answer.",
  cloudConfirmHeading: "Send to the cloud?",
  cloudSend: "Send and save",
  cloudHere: "Save on this device",
  cloudNotFaster: "The cloud is not estimated to be faster, so this save runs on this device.",
  jobCloudSummary: "{cloud} in the cloud, {device} on this device",
  jobCloudFellBack: "Made on this device: the cloud could not",
  placeCloud: "In the cloud",
  placeDevice: "On this device",
};
