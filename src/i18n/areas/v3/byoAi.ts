/**
 * Settings › Bring your own › Your own AI, with more than one provider (owner, 2 Dec 2026), and the note Edit › Auto ›
 * Second opinion shows when it moved on to the next provider. British English source; drafts for every full language
 * are in `byoAiDrafts.ts`. Provider and model names are never translated.
 */
export const byoAi = {
  byoOrderNote: "InFlight asks the first provider you’ve allowed. If it says your credit has run out, or that the key is refused, InFlight asks the next one and tells you. Nothing else moves a photo to another provider.",
  byoAdd: "Add an AI provider",
  byoAddAnother: "Add another provider",
  byoChooseProvider: "Choose a provider",
  byoUsedFirst: "Used first",
  byoMoveUp: "Move {name} up",
  byoMoveDown: "Move {name} down",
  byoRemove: "Remove",
  byoGetKey: "Get a key from {name}",
  byoGetKeyNote: "Opens {host} in your browser. Create a key there, then paste it here.",
  byoKeyKeep: "Leave empty to keep the key already saved.",
  byoFindModels: "Find models",
  byoFinding: "Asking {name} for its models. No photo is sent.",
  byoModelsFound: "Models to choose from: {count}. The cheapest that takes photos is chosen for you.",
  byoModelsFoundNoPrice: "Models to choose from: {count}. InFlight doesn’t know {name}’s prices, so choose one that takes photos.",
  byoNoModels: "{name} listed no model that can look at a photo. You can still type a model’s name.",
  byoTakesPhotos: "takes photos",
  byoNotKnownPhotos: "not known to take photos",
  byoCheapest: "cheapest known",
  byoFreeTier: "free tier",
  byoPricesUnknown: "InFlight doesn’t know {name}’s prices, so it can’t put the cheapest first.",
  byoFreeNote: "{name} has a free tier for some models. On the free tier, {name} uses what you send to improve its products; on the paid tier it doesn’t.",
  byoModelHint: "The model’s name, as {name} lists it.",
  byoErrCredit: "Your AI account has no credit left. Add credit with the provider, or add another provider to ask next.",
  byoMovedOnCredit: "{from} said there’s no credit left, so {to} was asked instead.",
  byoMovedOnKey: "{from} refused the key, so {to} was asked instead.",
  byoSignIn: "Sign in with {name}",
  byoSignInNote: "Opens {name} in your browser. It makes a key just for InFlight, which you can see or remove there at any time. Or paste a key below.",
  byoSignedIn: "Signed in. {name} made a key for InFlight.",
  byoSignInBlocked: "Your browser blocked the sign-in window. Allow pop-ups for this page and try again.",
  byoSignInFailed: "Signing in to {name} didn’t finish. Nothing changed. Try again, or paste a key instead.",
};
