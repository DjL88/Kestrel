import { plural } from '../../../core/locale';

/**
 * "Instagram-ready": one button that edits a photo with Auto, frames it for Instagram and saves it (a preview, off by
 * default). British English, the source for every translation.
 */
export const source = {
  button: "Instagram-ready",
  hint: "Edit this photo, frame it and save it for Instagram in one step.",
  start: (n: number) => plural(n, { one: `Getting ${n} photo ready for Instagram.`, other: `Getting ${n} photos ready for Instagram.` }),
  saved: (n: number) => plural(n, { one: `${n} photo saved for Instagram.`, other: `${n} photos saved for Instagram.` }),
  portrait: "Framed 4:5 round the subject.",
  square: "Framed square round the subject.",
  whole: "The whole picture is kept, because a tighter frame would cut the subject.",
  noSubject: "No clear subject was found, so the whole picture is kept.",
  tooTall: "The picture is taller than Instagram shows, so the middle is framed 4:5.",
  keptFrame: "The Instagram framing it already had is kept.",
  wide: "It is wider than Instagram shows, so Instagram will trim its sides.",
  tall: "It is taller than Instagram shows, so Instagram will trim its top and bottom.",
  autoApplied: "Auto edit applied.",
  keptEdit: "The edit this photo already had is kept.",
  choose: "Choose a photo first.",
  running: "Instagram-ready is still working. Wait for it to finish.",
  failed: (name: string) => `${name} could not be made ready for Instagram. No file was saved for it.`,
};
