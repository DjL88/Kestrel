/**
 * Choose brings back V2's culling refinements, simpler (owner, 1 Dec 2026: "no backward steps - just simplification of
 * workflow"): Undo and Redo for decisions, Search by file name, camera and lens, at least N stars (yours or the camera's),
 * Undecided, N for the next undecided photo and Move on after a decision. British English source; drafts for every full
 * language are in `chooseParityDrafts.ts`. Few words: labels of one to three words, tooltips of one line.
 */

export const chooseParity = {
  chFilterUndecided: "Undecided",
  chTipUndecidedFilter: "Photos with no Keep or Set aside yet.",
  chStarsHeading: "Stars",
  chTipStars: "At least this many stars: yours, or the camera's if you gave none.",
  chSearchLabel: "Search",
  chSearchPlaceholder: "File, camera or lens",
  chTipSearch: "Find photos by file name, camera or lens.",
  chSearchFound: "{count} found",
  chSearchNone: "Nothing found",
  chSearchPartial: "None has every word. Showing photos with: {words}",
  chSearchClear: "Clear search",
  chMoveOn: "Move on after a decision",
  chTipMoveOn: "After Keep or Set aside, go to the next undecided photo.",
  chNoneUndecided: "No undecided photos that way.",
  chMsgUndoOne: "Undone.",
  chMsgUndoMany: "Undone for {count} photos.",
  chMsgRedoOne: "Redone.",
  chMsgRedoMany: "Redone for {count} photos.",
  chMsgNothingToUndo: "Nothing to undo.",
  chMsgNothingToRedo: "Nothing to redo.",
  cmdNextToReview: "Next undecided photo",
  cmdPrevToReview: "Previous undecided photo",
};
