/**
 * Basic and Pro, cloud runs and the Basic watermark (owner, 1 Dec 2026; src/core/credits.ts). British English
 * source; drafts for every full language are in `plansDrafts.ts`. Shown only while the plans switch is on
 * (src/v3/ui/plans.ts), which is off by default. Never says a job "will" cost an exact amount: it is an estimate.
 */

export const plans = {
  planHeading: "Plan and cloud runs",
  planBasic: "Basic",
  planPro: "Pro",
  planPlus: "Pro Plus",
  planNow: "Plan: {plan}",
  planBasicWhat: "Everything works on this device. {credits} cloud runs a month once you sign up. Exports carry the InFlight kite.",
  planProWhat: "{credits} cloud runs a month. Change or remove the watermark.",
  planCreditsWhat: "A cloud run is one photo through one cloud task, such as checking it. Heavier tasks count as a few runs.",
  planCreditsMonthly: "This month: {left} of {included} cloud runs left, until {date}",
  planCreditsGrace: "Rolled over from last month: {left} cloud runs, until {date}",
  planCreditsTopUp: "Top-up runs: {left}. They never expire.",
  planCreditsSignIn: "Sign in to get your monthly cloud runs. Nothing on this device needs an account.",
  planCreditsVerify: "Confirm your email address to get your monthly cloud runs.",
  planCreditsOffline: "Offline. Last checked {date}. Work on this device carries on as normal.",
  planCreditsUnknown: "Cloud runs show here once you are online and signed in.",
  planUpgrade: "Upgrade to Pro",
  planTopUp: "Top up",
  markLockedNote: "On Basic the InFlight kite stays on your photos. You can change its size, ink and place. Pro lets you change or remove it.",
  markProOnly: "{name} (Pro)",
  cloudCreditsCost: "Uses about {credits} cloud runs. This is an estimate: anything done on this device instead is given back.",
  cloudCreditsLeft: "You have {total} cloud runs. About {after} left afterwards.",
  cloudCreditsShort: "Not enough cloud runs: this needs about {credits} and you have {total}. Top up, or save on this device.",
  cloudCreditsSignIn: "Sign in to use cloud runs. Saving on this device needs no account.",
  cloudSavesHere: "Full-size saves are made on this device for now. Cloud runs cover checking and culling.",
};
