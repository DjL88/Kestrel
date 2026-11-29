import { plural } from '../../../core/locale';

/**
 * "Ready to post": one button that edits a photo with Auto, frames each format ticked on it round the subject and saves
 * them (a preview, off by default). With no format ticked it picks one Instagram shape, which is what the Instagram
 * lines below say. British English, the source for every translation. The area keeps its first name, instagramReady.
 */
export const source = {
  button: "Ready to post",
  hint: "Edit this photo, frame each ticked format round the subject and save them in one step.",
  start: (n: number) => plural(n, { one: `Getting ${n} photo ready to post.`, other: `Getting ${n} photos ready to post.` }),
  saved: (n: number) => plural(n, { one: `${n} photo saved for Instagram.`, other: `${n} photos saved for Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} format framed round the subject.`, other: `${n} formats framed round the subject.` }),
  formatsCut: (names: string) => `Part of the subject is outside ${names}, so check the framing there.`,
  formatsKept: (n: number) => plural(n, { one: `${n} kept the framing it already had.`, other: `${n} kept the framing they already had.` }),
  formatsMiddle: "No clear subject was found, so each ticked format shows the middle of the picture.",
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
  running: "Ready to post is still working. Wait for it to finish.",
  failed: (name: string) => `${name} could not be made ready to post. No file was saved for it.`,
};
