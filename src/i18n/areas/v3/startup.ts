/**
 * What InFlight says before it starts, when this device's web engine is too old to read photos (src/v3/main.tsx,
 * src/core/webEngine.ts): V3 reads every photo in workers with OffscreenCanvas, which Safari has only from 16.4. The Mac
 * app starts from macOS 11, where Safari can be updated to 16.4 or later; this is for a Mac (or browser) that has not
 * been. British English source; drafts for every full language are in `startupDrafts.ts`.
 */
export const startup = {
  engineTooOldTitle: "An update is needed",
  engineTooOldApp: "This computer’s web engine is too old for InFlight. On a Mac, install the latest Safari from Software Update. Then open InFlight again.",
  engineTooOldBrowser: "This browser is too old for InFlight. Open it in a current Safari, Chrome, Edge or Firefox.",
  engineTooOldSafe: "Nothing was changed. Your photos are as they were.",
};
