/**
 * Settings › Your own AI (src/v3/ui/AiSection.tsx) and Edit › Auto › Second opinion. The provider names, field labels
 * and error words come from the V2 `aiReview` area, so one setup reads the same in both. British English source; drafts
 * for every full language are in `ownAiDrafts.ts`.
 */
export const ownAi = {
  ownAiHeading: "Your own AI",
  ownAiIntro: "Optional, and off until you set it up. Use your own AI account, or a model on this computer, for a second opinion on a photo’s colour and light. InFlight’s own checks always work without it.",
  ownAiNotSetUp: "Not set up. Nothing is sent anywhere.",
  ownAiTest: "Test connection",
  ownAiTesting: "Checking…",
  ownAiTestOk: "Your AI answered. No photo was sent.",
  ownAiSendSwitch: "Allow sending a preview to {host}",
  ownAiSendOff: "Off: no photo is sent until you switch this on.",
  ownAiNotReady: "Wait until the photo’s exact picture is ready, then ask again.",
  ownAiStale: "The photo changed after your AI looked at it. Ask again to get suggestions for it as it is now.",
  ownAiStep: "Second opinion",
};
