/**
 * InFlight V3 Settings › Account once signed in: the email and whether it is verified, the plan on this device, and the
 * offline and "not in this version" lines around V2's own "Ways to sign in" and "Your data and your account" panels
 * (those keep their V2 words, already in every language). British English; drafts for every full language are in
 * `accountScreenDrafts.ts`. Accounts stay optional: no line here may suggest that local work needs one.
 */

export const accountScreen = {
  accountEmailLine: "Email: {email}",
  accountSignedInWith: "Signed in with {way}",
  accountEmailVerified: "Email verified",
  accountEmailUnverified: "Email not verified yet. Open the link in the email we sent you.",
  accountResendVerification: "Send the link again",
  accountVerificationSent: "Link sent. Open it, then come back here.",
  accountAlreadyVerified: "Your email is already verified.",
  accountVerificationFailed: "Could not send the link. Try again.",
  accountPlanBasic: "Plan: Basic",
  accountPlanPro: "Plan: Pro",
  accountPlanChecking: "Plan: checking on this device…",
  accountPlanOfflineUntil: "Pro works offline on this device until {date}.",
  accountOffline: "Offline. Changes to your account wait until you are back online. Everything on this device keeps working.",
  accountDataUnavailable: "Download my data and Delete my account are not available in this version yet.",
  accountReading: "Reading your account…",
};
