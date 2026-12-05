/**
 * Applying a Lightroom develop preset (.xmp) from the photo's right-click menu (src/core/lightroomPreset.ts). British
 * English; drafts in `lrPresetDrafts.ts`. Honest by rule: every setting not applied is named, never dropped silently.
 */
export const lrPreset = {
  ctxApplyLrPreset: "Apply Lightroom preset (.xmp or .lrtemplate)…",
  lrPresetMappedList: "Applied from the file: {done}.",
  lrPresetStep: "Lightroom preset {name}",
  lrPresetApplied: "Applied {name}: {count} settings, approximately. Not applied: {left}",
  lrPresetAppliedAll: "Applied {name}: {count} settings, approximately.",
  lrPresetNothing: "Nothing in {name} that InFlight can apply. Not applied: {left}",
  lrPresetUnreadable: "That file is not a Lightroom develop preset, or is from Lightroom before 2012.",
};
