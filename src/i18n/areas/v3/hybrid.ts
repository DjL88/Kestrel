/**
 * The hybrid pipeline (src/core/processingTarget.ts `routeStage`): which stages may use cloud processing, where each
 * stage's work ran, and the offline badge. British English source; drafts in `hybridDrafts.ts`.
 */
export const hybrid = {
  cloudStagesHeading: "Also use it for",
  cloudStageHalf: "Edit previews of your picks",
  cloudStageHalfNote: "Sends the RAW originals of your picks and brings back their edit previews, only when that is quicker. The service keeps nothing.",
  cloudStageModels: "Subject models",
  cloudStageModelsNote: "Sends a small preview of each photo, never the RAW, when the service offers the models.",
  cloudStageLocal: "Import and culling always run on this device: measuring here is quicker than sending.",
  cloudOfflineBadge: "Offline: working on this device",
  cloudReachableBadge: "Service reachable",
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
