/**
 * InFlight V3 words for styles with areas, Auto's "Subject stands out" line and the Styles Library (owner, 1 Dec 2026).
 * British English source; drafts for every full language are in `styleAreasDrafts.ts`. The sky is always said to be
 * approximate (the top of the frame, bright parts): nothing recognises a sky.
 */

export const styleAreas = {
  // Auto: the background made gently darker on a trusted subject
  autoTitleSeparation: "Subject stands out",
  autoPartSeparation: "Background a little darker, so the subject stands out",

  // Styles with areas
  stylesRuleAreas: "A style adds a look on top of Auto. Some also adjust the subject, background or sky. Your own masks, the crop and the original are never changed.",
  styleAreaDramaticSky: "Dramatic sky",
  styleAreaSubjectPop: "Subject pop",
  styleAreaSoftBackground: "Soft background",
  styleAreaSubject: "subject",
  styleAreaBackground: "background",
  styleAreaSky: "sky (approximate)",
  styleAreasLine: "Adjusts: {areas}",
  styleAreaSkyNote: "Sky means the top of the frame, bright parts only. It is not recognised, so check it.",
  styleAreaSkipped: "The {area} step was skipped: {reason}.",
  styleAreaSkipNoSubject: "no subject was found in this photo",
  styleAreaSkipLowConfidence: "the subject was found only roughly",
  styleAreaSkipFull: "this photo already has six areas",
  styleAreaSkipInvalid: "it could not be placed on this photo",

  // The Styles Library
  stylesLibrarySource: "Library",
  libraryTitle: "Library",
  libraryHint: "Styles other people shared, checked before they are listed.",
  libraryCheck: "Check for shared styles",
  libraryLoading: "Looking for shared styles…",
  libraryKept: "Shared styles kept on this device.",
  libraryCount: "{count} shared styles.",
  libraryEmpty: "No shared styles yet.",
  libraryNotInBuild: "The Library is not part of this build.",
  libraryUnavailable: "The Library is not switched on yet.",
  libraryOffline: "Can't reach the Library just now. Showing the styles kept on this device from {day}.",
  libraryOfflineNone: "Can't reach the Library just now, and none are kept on this device yet. Try again when you're online.",
  libraryShareWhich: "Style to share",
  libraryShare: "Share…",
  libraryShareAsk: "Share \"{name}\" to the Library?",
  libraryShareWhat: "Sent: its name, genre and slider numbers only. Never your photos, your name, camera or places. Others don't see who shared it. It is listed only after a check, and you can withdraw it here.",
  libraryShareAgree: "Share it",
  libraryShareSent: "Shared. \"{name}\" will be listed once it has been checked.",
  librarySignedOut: "Sign in first (Settings › Account). Nothing was sent.",
  libraryShareOffline: "You're offline, so nothing was sent. Try again when you're online.",
  libraryShareUnavailable: "The Library is not taking styles yet. Nothing was sent.",
  libraryShareFull: "You've shared the most styles allowed. Withdraw one first.",
  libraryShareBusy: "Too many shares just now. Try again later.",
  libraryShareRefused: "The Library could not accept this style. Try a plainer name.",
  libraryShareFailed: "Sharing didn't work. Nothing changed on this device.",
  libraryYourShared: "Your shared styles",
  libraryShared: "\"{name}\" is shared",
  libraryWithdraw: "Withdraw",
  libraryWithdrawn: "Withdrawn. \"{name}\" was deleted from the Library.",
  libraryWithdrawFailed: "Couldn't withdraw it just now. Try again when you're online.",
};
