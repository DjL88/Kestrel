/**
 * InFlight V3 words for colour LUTs (.cube) in Edit › Styles, and the before/after label on style previews (B4/B6).
 * British English source; drafts for every full language are in `lutWordsDrafts.ts`. LUTs are said to expect ordinary
 * display pictures: nothing is guessed about what a LUT was made for.
 */

export const lutWords = {
  stylesBefore: "Before",
  lutTitle: "Colour LUTs (.cube)",
  lutHint: "A .cube file from another app, put on top of your edit. It expects ordinary pictures: a LUT made for log video will look wrong.",
  lutImport: "Import .cube file",
  lutNone: "No LUTs on this device yet.",
  lutUse: "Use {name}",
  lutAmount: "LUT amount",
  lutRemove: "Remove LUT",
  lutForget: "Remove from device",
  lutAdded: "Added \"{name}\".",
  lutBad: "That file is not a usable .cube LUT.",
  lutTooBig: "That LUT is too large (over 12 MB, or more than 65 points per side).",
  lutFull: "Remove a LUT from this device to make room (24 at most).",
  lutSession: "Storage is off here, so this LUT is kept only until the app closes.",
  lutMissing: "This photo uses the LUT \"{name}\", which is not on this device. Import the same .cube file to see it.",
};
