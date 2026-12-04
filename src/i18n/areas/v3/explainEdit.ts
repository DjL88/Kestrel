/**
 * X10 "Explain the edit" (src/core/explainEdit.ts): the Light check's reason, with a measured number, and its one
 * undoable step. British English; drafts in `explainEditDrafts.ts`. {amount} is a signed slider value, {stops} a
 * measured number of stops, {share} a measured share, {control} a slider's name.
 */
export const explainEdit = {
  explainSubjectDark: "Why: the subject measures about {stops} stops below mid-grey. Exposure {amount} brings it up without clipping more of the picture.",
  explainSubjectClipped: "Why: {share} of the subject is pure white. Highlights {amount} tones the brightest areas down; pure white in the file may not come back.",
  explainHighlights: "Why: {share} of the picture is pure white. Highlights {amount} tones the brightest areas down; pure white in the file may not come back.",
  explainShadows: "Why: {share} of the picture is pure black. Shadows {amount} lifts the darkest areas; pure black in the file may not come back.",
  explainApply: "Apply {control} {amount}",
};
