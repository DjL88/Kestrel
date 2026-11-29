import { proposeCrop, type SubjectFractions } from './proposeCrop';

/**
 * Where a format of any shape should sit on a picture so that it holds the subject (owner, 29 Nov 2026: "crop the
 * formats to the best position", for whatever formats the person has ticked, not one platform's). This only DECIDES
 * the rectangle. It never crops or saves anything: the caller stores it through the ordinary crop path, so it shows on
 * the canvas, can be moved there, and is one step in the format's history.
 *
 * A format has a fixed shape, so there are four outcomes, and the caller is told which:
 *  - 'held':  the whole subject is inside with room round it. The crop suggestion's own rules place it (near a third,
 *             never enlarged past its limit); when they suggest nothing, the largest frame is centred on the subject.
 *  - 'tight': the subject is inside, but the shape leaves less room than FRAME_MARGIN on some side.
 *  - 'cut':   the subject is wider or taller than this shape can show (a formation in a 9:16 story). The largest frame
 *             is centred on it, which loses least, and the person is told to check it. Nothing is hidden.
 *  - 'none':  no known subject. Nothing is guessed: the format keeps its own middle.
 */

/** Room kept between the subject and the frame's edge, as a share of the frame. */
export const FRAME_MARGIN = 0.06;

export type FrameFit = 'held' | 'tight' | 'cut' | 'none';

export interface FormatFrame {
  /** The part of the picture the format shows, in fractions of it. Null leaves the format's crop as it is. */
  rect: SubjectFractions | null;
  fit: FrameFit;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A box that lies inside the picture and has some size. Anything else is no subject, never a guess. */
export function usableBox(box: SubjectFractions | null | undefined): box is SubjectFractions {
  return !!box && [box.x0, box.y0, box.x1, box.y1].every(finite) && box.x0 >= 0 && box.y0 >= 0 && box.x1 <= 1 && box.y1 <= 1
    && box.x1 - box.x0 > 0.005 && box.y1 - box.y0 > 0.005;
}

/** The largest frame of `aspect` inside a picture of `pictureAspect`, as shares of the picture's width and height. */
export function largestFrame(pictureAspect: number, aspect: number): { w: number; h: number } {
  return { w: Math.min(1, aspect / pictureAspect), h: Math.min(1, pictureAspect / aspect) };
}

/** Does the subject sit inside the largest frame of this shape, with `margin` of the frame clear on every side? */
export function subjectFits(box: SubjectFractions, pictureAspect: number, aspect: number, margin = FRAME_MARGIN): boolean {
  const frame = largestFrame(pictureAspect, aspect);
  return box.x1 - box.x0 <= frame.w * (1 - 2 * margin) && box.y1 - box.y0 <= frame.h * (1 - 2 * margin);
}

/**
 * The frame of `aspect` round the subject. The crop suggestion's own rules come first (subject near a third, never
 * enlarged past its limit, never cut). When they suggest nothing, the largest frame is centred on the subject and kept
 * inside the picture, with the subject's margin kept wherever the picture and the shape allow it.
 */
export function frameRound(box: SubjectFractions, width: number, height: number, aspect: number): SubjectFractions {
  const suggested = proposeCrop({ box, imageWidth: width, imageHeight: height, aspect });
  if (suggested) return { x0: suggested.x0, y0: suggested.y0, x1: suggested.x1, y1: suggested.y1 };
  const frame = largestFrame(width / height, aspect);
  const place = (low: number, high: number, size: number) => {
    const centred = (low + high) / 2 - size / 2;
    // Inside the picture, and with the subject's margin kept where the picture allows it.
    const least = Math.max(0, high + size * FRAME_MARGIN - size);
    const most = Math.min(1 - size, low - size * FRAME_MARGIN);
    return Math.min(1 - size, Math.max(0, least <= most ? Math.min(most, Math.max(least, centred)) : centred));
  };
  const x0 = place(box.x0, box.x1, frame.w), y0 = place(box.y0, box.y1, frame.h);
  return { x0, y0, x1: x0 + frame.w, y1: y0 + frame.h };
}

/**
 * Where a format of shape `aspect` (width over height) should sit on a picture of `width` × `height` (any scale).
 * Null when the picture or the shape has no usable size.
 */
export function frameFormat(input: { width: number; height: number; aspect: number; subject?: SubjectFractions | null }): FormatFrame | null {
  const { width, height, aspect } = input;
  if (!finite(width) || !finite(height) || !finite(aspect) || width <= 0 || height <= 0 || aspect <= 0) return null;
  if (!usableBox(input.subject)) return { rect: null, fit: 'none' };
  const subject = input.subject;
  const pictureAspect = width / height;
  const rect = frameRound(subject, width, height, aspect);
  if (subjectFits(subject, pictureAspect, aspect)) return { rect, fit: 'held' };
  return { rect, fit: subjectFits(subject, pictureAspect, aspect, 0) ? 'tight' : 'cut' };
}
