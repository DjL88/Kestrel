/**
 * Basic and Pro, cloud credits and the Basic watermark (owner, 1 Dec 2026; src/core/credits.ts). British English
 * source; drafts for every full language are in `plansDrafts.ts`. Shown only while the plans switch is on
 * (src/v3/ui/plans.ts), which is off by default. Never says a job "will" cost an exact amount: it is an estimate.
 */

export const plans = {
  planHeading: "Plan and credits",
  planBasic: "Basic",
  planPro: "Pro",
  planPlus: "Pro Plus",
  planNow: "Plan: {plan}",
  planBasicWhat: "Everything works on this device. {credits} cloud credits a month once you sign in. Exports carry the InFlight kite.",
  planProWhat: "{credits} cloud credits a month. Change or remove the watermark.",
  planCreditsWhat: "A credit is one light cloud task, such as analysing one photo. Saving a full-size photo uses 5 to 10.",
  planCreditsMonthly: "This month: {left} of {included} credits left, until {date}",
  planCreditsGrace: "From last month: {left} credits, used first until {date}",
  planCreditsTopUp: "Top-up credits: {left}. They never expire.",
  planCreditsSignIn: "Sign in to get your monthly cloud credits. Nothing on this device needs an account.",
  planCreditsVerify: "Confirm your email address to get your monthly cloud credits.",
  planCreditsOffline: "Offline. Last checked {date}. Work on this device carries on as normal.",
  planCreditsUnknown: "Credits show here once you are online and signed in.",
  planUpgrade: "Upgrade to Pro",
  planTopUp: "Top up",
  markLockedNote: "On Basic the InFlight kite stays on your photos. You can change its size, ink and place. Pro lets you change or remove it.",
  markProOnly: "{name} (Pro)",
  cloudCreditsCost: "Uses about {credits} credits. This is an estimate: anything done on this device instead is given back.",
  cloudCreditsLeft: "You have {total} credits. About {after} left afterwards.",
  cloudCreditsShort: "Not enough credits: this needs about {credits} and you have {total}. Top up, or save on this device.",
  cloudCreditsSignIn: "Sign in to use cloud credits. Saving on this device needs no account.",
};
