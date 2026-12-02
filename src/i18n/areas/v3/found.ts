/**
 * InFlight V3: what the background pipeline found, in words: subject kinds for Choose's groups and chips, species with
 * "may be" when unsure, per-photo readiness, the Masks tab's taps with the subject outline pack, and the model switches
 * in Settings. British English source; drafts for every full language are in `foundDrafts.ts`. Few words: the tooltips
 * (tip…) carry the detail.
 */
export const found = {
  // Subject kinds, as group names and chips (plural).
  kindBird: "Birds",
  kindMammal: "Mammals",
  kindAnimal: "Animals",
  kindDog: "Dogs",
  kindCat: "Cats",
  kindHorse: "Horses",
  kindInsect: "Insects",
  kindButterfly: "Butterflies",
  kindAircraft: "Aircraft",
  kindHelicopter: "Helicopters",
  kindVehicle: "Vehicles",
  kindBoat: "Boats",
  kindTrain: "Trains",
  kindPerson: "People",
  kindFlower: "Flowers",
  kindPlant: "Plants",
  kindLandscape: "Landscapes",
  kindSeascape: "Seascapes",
  kindSky: "Sky",
  kindNightSky: "Night sky",
  kindBuilding: "Buildings",
  kindScene: "Scenes",
  /** A kind group with several sure species: "Birds · 3 kinds". */
  chGroupKinds: "{kind} · {count} kinds",
  /** A kind group or chip whose named photos all agree, the rest unnamed: "White-throated Dippers · named on 38 of 102". */
  chGroupNamedOf: "{species} · named on {named} of {count}",
  chBySubjectsHintPack: "By what each photo shows, then by look-alike subjects",
  chTipKindGroup: "Found by the subject labels pack on this device. Check before you share.",
  // The subject chip row in Choose.
  subjectChipsLabel: "Subjects",
  tipSubjectChip: "Show only these photos. Press again to show all.",
  /** A species named below the sure share. */
  foundNotSure: "Not sure",
  /** Said (not shown) for a model's name on a tile, shown there as "?": a suggestion to confirm, never a fact. */
  foundSuggested: "Suggested",
  tipSpeciesSure: "Suggested by the species pack: the closest name among those it knows, not a certainty. Check before you share.",
  tipSpeciesMayBe: "A suggestion, not certain. Check it yourself.",
  // Readiness badges (tiles and Edit), from the background pipeline.
  readyToEdit: "Ready to edit",
  readyDeveloping: "Developing",
  readyFinding: "Finding subject",
  tipReadiness: "Prepared in the background, so Edit opens at once.",
  // Edit › Masks.
  maskSubjectFound: "Subject found automatically",
  maskTapAdd: "Add",
  maskTapRemove: "Take away",
  maskTapDone: "Done",
  maskTapHintPack: "Tap to add. Alt-click or long-press to take away.",
  maskTapHintMore: "Tap to add similar colour. Alt-click or long-press to take away.",
  maskTapFirstAdds: "The first tap adds an area.",
  tipMaskTapPack: "Tap the photo: the subject outline pack finds the object you tap.",
  tipMaskTapRemove: "Taps take that part away. Alt-click or a long press does the same.",
  maskKindTapped: "Tapped area",
  maskByPack: "Drawn by the subject outline pack on this device; edge refined on the photo.",
  maskByBuiltIn: "Found by the built-in subject finder (no model).",
  maskBySimilar: "Built-in similar colour and brightness (no model). Approximate.",
  maskTapReading: "Reading the photo for Tap an area…",
  maskTapFellBack: "The subject outline pack could not answer that tap, so the built-in similar-colour selection was used.",
  maskTapKeys: "Keyboard: arrow keys move the point, Enter adds, Shift+Enter takes away.",
  maskTapPoint: "Tap point: {x}% across, {y}% down",
  maskBetterSubject: "A better subject outline is ready (on this device). Using it redraws Auto's subject adjustments on it.",
  maskBetterSubjectUse: "Use it",
  // Settings › Models.
  packUse: "Use",
  tipPackUse: "Off: the built-in method does this job.",
};
