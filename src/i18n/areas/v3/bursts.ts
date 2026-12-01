/**
 * InFlight V3 Choose: the words of the burst compare at 100% and the one-line shoot summary. British English source;
 * drafts for every full language are in `burstsDrafts.ts` (a missing draft is a TypeScript error). Few words: labels of
 * one to three words, one-line tooltips. The `burst*` reason and note keys are the ones `src/core/burstCompare.ts`
 * returns. Never a claim about eyes: the compare does not look for them, and says so.
 */

export const bursts = {
  // Reasons (from src/core/burstCompare.ts)
  burstReasonSharperSubject: "Sharper on the subject",
  burstReasonSharperOverall: "Sharper overall",
  burstReasonNotCut: "Subject not cut",
  burstReasonLessBlurRisk: "Less blur risk",
  burstReasonBetterLightSubject: "Better light on subject",
  burstReasonBetterLightFrame: "Better light",
  burstReasonFewerClipped: "Fewer blown highlights",
  burstReasonLessNoise: "Less noise",
  burstReasonYourChoice: "Your choice",
  burstReasonTooClose: "Too close to call",
  // Notes about the whole comparison
  burstEyesUnknown: "Eyes not checked",
  burstSomeNotAligned: "Some frames not lined up",
  burstSubjectUnknown: "No subject found: middle shown",

  // The compare view
  bcTitle: "Burst at 100%",
  bcOf: "Top {shown} of {count}",
  bcLabel: "Burst compare at 100%",
  bcClose: "Close",
  bcTipClose: "Back to the photos. Nothing is changed.",
  bcFrame: "Frame {rank}",
  bcFrameLabel: "Frame {rank} of {shown}: {name}",
  bcNotThis: "Not this",
  bcTipNotThis: "Set this frame aside. Nothing is deleted.",
  bcTipKeep: "Keep this frame.",
  bcTipStars: "Your own stars for this frame.",
  bcPrevious: "Previous frame",
  bcNext: "Next frame",
  bcTipPrevious: "Move to the frame on the left.",
  bcTipNext: "Move to the frame on the right.",
  bcLoading: "Cutting 100% crop…",
  bcNoCrop: "No full-size preview",
  bcNothing: "Nothing measured stands out",
  bcNotMeasured: "Frames still being measured",
  bcOnSubject: "On the subject",
  bcOnFocus: "On the focus point",
  bcLinedUp: "Lined up with frame 1",
  bcSameFraming: "Same framing",
  bcOnMiddle: "Middle of the frame",
  bcKeys: "← → move · P keep · X not this · 1–5 stars · Esc close",
  bcTipOpen: "Compare the top 3 frames at 100%.",

  // A burst opened in place in Choose (the bar above the grid)
  bxShowAll: "Show all {count}",
  bxTipShowAll: "Show every frame of this burst here, best first. Nothing is changed.",
  bxFold: "Fold the burst",
  bxTipFold: "Show only the best frame again. Nothing is changed.",
  bxHeading: "Burst of {count} · every frame",
  bxBest: "Best",
  bxRank: "{rank} of {count}",

  // The one-line shoot summary
  ssLabel: "Shoot summary",
  ssTip: "From the measuring. Nothing is decided for you.",
  ssBest: "{count} best",
  ssHeld: "{count} held for you",
  ssLight: "best light {time}",
};
