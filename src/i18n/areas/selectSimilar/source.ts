/**
 * Select similar area (a preview): a tap selects touching pixels of similar colour and brightness, with no model. It
 * never claims to find or outline a subject. British English, the source for every translation.
 */
export const source = {
  tool: `Select similar area`,
  about: `Selects touching pixels of similar colour and brightness to the spot you tap. It does not find or outline the subject.`,
  start: `Select similar area`,
  reading: `Getting the photo ready…`,
  ready: `Tap an area on the photo. Touching pixels of similar colour and brightness are selected.`,
  removeHint: `In Remove mode, or with Alt held, a tap takes an area away.`,
  working: `Updating the selection…`,
  scope: `What you tap`,
  scopeObject: `Object or patch`,
  scopeBackground: `Sky or background`,
  scopeNote: `Sky or background follows gentle changes of colour, such as a sky. On a subject it can spread too far.`,
  areas: (n: number) => `Areas selected: ${n}`,
  newArea: `New area`,
  tapLayer: `Tap here to select a similar area`,
  keyboard: `Arrow keys move the pointer. Enter selects there; Alt and Enter takes an area away.`,
  nothing: `Nothing was selected there. Try another spot.`,
  spreads: (pct: number) => `That area spread over more than ${pct}% of the photo, so nothing was changed. For a sky or background, choose Sky or background.`,
  large: (pct: number) => `The selection covers about ${pct}% of the photo. Check it before you edit.`,
  failed: `Select similar area stopped. Nothing was changed.`,
  layerName: `Similar area`,
  layerNameOutside: `Outside similar area`,
  nextTap: (scope: string) => `Next tap: ${scope}.`,
};
