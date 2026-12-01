/**
 * Words for a photo's place from its GPS position (owner, 1 Dec 2026: "yes please include the placenames"): Choose ›
 * This photo, Edit's info line, Share's “Place” overlay field, Group by Place, and Settings › Place names. British
 * English, the source for the drafts in `placeNamesDrafts.ts`. Honest by rule: always "Near …" (the nearest town, never
 * an exact spot), and unknown stays unknown. Names are proper nouns from GeoNames and are never translated.
 */
export const placeNames = {
  placeLabel: "Place",
  placeTip: "Worked out on this device from the photo's GPS position: the nearest town within 10 km. Place names from GeoNames (CC BY 4.0).",
  placeNear: "Near {where}",
  placeNoGps: "Not known: the file has no GPS position",
  placeFinding: "Working out the place…",
  placeNotRead: "Not known: the place names could not be read",
  placeNoneNearby: "No named place nearby",

  // Choose › Group by
  chByPlace: "Place",
  chTipGroupByPlace: "Group by the town each photo was taken near, from its GPS position. Worked out on this device.",
  chGroupNoPlace: "Place not known",

  // Share › Overlay: the “Place” field
  sharePlaceLabel: "Place on this photo",
  sharePlaceNone: "No place known",
  sharePlaceYours: "Your words are used for “Place”.",
  sharePlaceFromGps: "From its GPS position. Type to use your own words.",
  sharePlaceNoneHint: "This photo has no place. Type one to use it for “Place”.",
  sharePlaceReset: "Use the GPS place",

  // Settings › Place names
  placeNamesHeading: "Place names",
  placeNamesNote: "A photo with a GPS position shows the town it was taken near, worked out on this device. Nothing is uploaded. Place names from GeoNames (CC BY 4.0).",
  placeInFilesSwitch: "Put the place in saved files",
  placeInFilesNote: "Off unless you turn it on. Saved JPEGs then carry the town, region and country, so anyone you send them to can see roughly where they were taken. The GPS position itself is never written. 16-bit TIFFs are saved without it.",
};
