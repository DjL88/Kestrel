/**
 * The hybrid pipeline (src/core/processingTarget.ts `routeStage`): which stages may use cloud processing, where each
 * stage's work ran, and the offline badge. British English source; drafts in `hybridDrafts.ts`.
 */
export const hybrid = {
  cloudStagesHeading: "Also use it for",
  cloudStageHalf: "Edit previews of your picks",
  cloudStageHalfNote: "Can send the RAW originals of your picks to make their edit previews, only when that is quicker and only after you confirm which ones.",
  cloudStageModels: "Subject models",
  cloudStageModelsNote: "Can send a small preview of each photo, never the RAW, when the service offers the models and you confirm.",
  cloudStageLocal: "Import and culling always run on this device: measuring here is quicker than sending.",
  cloudOfflineBadge: "Offline: working on this device",
  cloudReachableBadge: "Service reachable",
  cloudTimeoutBadge: "The cloud did not answer in time: working on this device",
  cloudUnavailableBadge: "Cloud processing unavailable: working on this device",
  stageConsentSend: "Send",
  stageConsentHere: "Keep on this device",
  hybridHeading: "Where work ran",
  hybridLine: "{stage}: {cloud} in the cloud, {device} on this device",
  hybridWithReason: "{line} — {why}",
  stageMeasure: "Import",
  stageCull: "Culling",
  stageDevelopHalf: "Edit previews",
  stageDevelopFull: "Full-size develops",
  stageAnalyse: "Subject models",
  stageExport: "Saves",
  hybridWhyOffline: "connection lost",
  hybridWhyTimeout: "the service took too long",
  hybridWhyRefused: "the service refused",
  hybridWhyError: "the service failed",
  hybridWhySwitchedOff: "cloud processing switched off",
};
