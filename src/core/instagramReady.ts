import { proposeCrop, type SubjectFractions } from './proposeCrop';

/**
 * "Instagram-ready" (owner, 28 Nov 2026: import a RAW and get a photo out that is ready for Instagram, without pressing
 * lots of buttons). This file only DECIDES the shape and the framing for one picture. It never edits, crops or saves
 * anything: the caller applies the plan through the ordinary format, crop and export paths, so every step can be undone
 * and the original is never touched.
 *
 * Instagram's own limits (checked 28 Nov 2026): a feed post is 1,080 pixels wide and may be anything from 1.91:1 (wide)
 * to 3:4 (tall). 4:5 at 1,080 × 1,350 is the dependable tall post, and the profile grid shows the middle 3:4 of it, so
 * the subject is kept clear of the left and right edges. Platforms change these: they are starting points, not promises.
 *
 * The choice, in order:
 *  1. A subject that fits a 4:5 frame with room round it gets 4:5, the shape that fills most of a phone screen.
 *  2. A subject too wide for that but fine in a square gets a square.
 *  3. Otherwise the whole picture is kept at its own shape: a subject is never cut to fit a format.
 *  4. With no known subject nothing is guessed: the whole picture is kept, unless it is taller than Instagram shows
 *     (taller than 3:4), and then the middle 4:5 is used.
 */

export const INSTAGRAM_WIDTH = 1080;
export const INSTAGRAM_PORTRAIT = { width: 1080, height: 1350 } as const;
export const INSTAGRAM_SQUARE = { width: 1080, height: 1080 } as const;
/** Width over height of the widest and the tallest picture the feed shows without trimming. */
export const INSTAGRAM_WIDEST = 1.91;
export const INSTAGRAM_TALLEST = 3 / 4;
const PORTRAIT_ASPECT = INSTAGRAM_PORTRAIT.width / INSTAGRAM_PORTRAIT.height;

/** Room kept between the subject and the frame's edge, as a share of the frame. Also covers the grid's 3:4 trim of a 4:5 post. */
export const INSTAGRAM_MARGIN = 0.06;

export type InstagramShape = 'portrait' | 'square' | 'whole';
export type InstagramReason = 'subject-portrait' | 'subject-square' | 'subject-whole' | 'no-subject' | 'too-tall';

export interface InstagramPlan {
  shape: InstagramShape;
  reason: InstagramReason;
  /** Width over height of the frame. */
  aspect: number;
  /** The size asked for. The export never enlarges, so a small picture comes out at its own size and says so. */
  width: number;
  height: number;
  /** The part of the picture the frame shows, in fractions of it. Null means the largest centred frame of this shape. */
  rect: SubjectFractions | null;
  /** True when the picture is wider than Instagram shows, so Instagram itself will trim the sides. Said, never hidden. */
  widerThanInstagram: boolean;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function usableBox(box: SubjectFractions | null | undefined): box is SubjectFractions {
  return !!box && [box.x0, box.y0, box.x1, box.y1].every(finite) && box.x0 >= 0 && box.y0 >= 0 && box.x1 <= 1 && box.y1 <= 1
    && box.x1 - box.x0 > 0.005 && box.y1 - box.y0 > 0.005;
}

/** The largest frame of `aspect` inside a picture of `pictureAspect`, as shares of the picture's width and height. */
function largestFrame(pictureAspect: number, aspect: number): { w: number; h: number } {
  return { w: Math.min(1, aspect / pictureAspect), h: Math.min(1, pictureAspect / aspect) };
}

/** Does the subject sit inside the largest frame of this shape with its margin on every side? */
function fits(box: SubjectFractions, pictureAspect: number, aspect: number): boolean {
  const frame = largestFrame(pictureAspect, aspect);
  return box.x1 - box.x0 <= frame.w * (1 - 2 * INSTAGRAM_MARGIN) && box.y1 - box.y0 <= frame.h * (1 - 2 * INSTAGRAM_MARGIN);
}

/**
 * The frame of `aspect` round the subject. The crop suggestion's own rules come first (subject near a third, never
 * enlarged past its limit, never cut). When they suggest nothing, the largest frame is centred on the subject and kept
 * inside the picture, which still holds the whole subject with its margin because it was checked to fit.
 */
function frameRound(box: SubjectFractions, width: number, height: number, aspect: number): SubjectFractions {
  const suggested = proposeCrop({ box, imageWidth: width, imageHeight: height, aspect });
  if (suggested) return { x0: suggested.x0, y0: suggested.y0, x1: suggested.x1, y1: suggested.y1 };
  const frame = largestFrame(width / height, aspect);
  const place = (low: number, high: number, size: number) => {
    const centred = (low + high) / 2 - size / 2;
    // Inside the picture, and with the subject's margin kept where the picture allows it.
    const least = Math.max(0, high + size * INSTAGRAM_MARGIN - size);
    const most = Math.min(1 - size, low - size * INSTAGRAM_MARGIN);
    return Math.min(1 - size, Math.max(0, least <= most ? Math.min(most, Math.max(least, centred)) : centred));
  };
  const x0 = place(box.x0, box.x1, frame.w), y0 = place(box.y0, box.y1, frame.h);
  return { x0, y0, x1: x0 + frame.w, y1: y0 + frame.h };
}

/** The shape and framing for one picture. `width` and `height` are the framed picture's own pixels (any scale). */
export function planInstagram(input: { width: number; height: number; subject?: SubjectFractions | null }): InstagramPlan | null {
  const { width, height } = input;
  if (!finite(width) || !finite(height) || width <= 0 || height <= 0) return null;
  const pictureAspect = width / height;
  const whole = (reason: InstagramReason): InstagramPlan => ({
    shape: 'whole', reason, aspect: pictureAspect, width: INSTAGRAM_WIDTH, height: Math.max(1, Math.round(INSTAGRAM_WIDTH / pictureAspect)),
    rect: null, widerThanInstagram: pictureAspect > INSTAGRAM_WIDEST + 1e-6,
  });
  const framed = (shape: 'portrait' | 'square', reason: InstagramReason, rect: SubjectFractions | null): InstagramPlan => ({
    shape, reason, aspect: shape === 'portrait' ? PORTRAIT_ASPECT : 1,
    ...(shape === 'portrait' ? INSTAGRAM_PORTRAIT : INSTAGRAM_SQUARE), rect, widerThanInstagram: false,
  });
  const subject = usableBox(input.subject) ? input.subject : null;
  // Taller than the feed shows: it has to be framed. 4:5 round the subject when one is known, else the middle.
  if (pictureAspect < INSTAGRAM_TALLEST - 1e-6) {
    return framed('portrait', subject ? 'subject-portrait' : 'too-tall', subject ? frameRound(subject, width, height, PORTRAIT_ASPECT) : null);
  }
  if (!subject) return whole('no-subject');
  if (fits(subject, pictureAspect, PORTRAIT_ASPECT)) return framed('portrait', 'subject-portrait', frameRound(subject, width, height, PORTRAIT_ASPECT));
  if (fits(subject, pictureAspect, 1)) return framed('square', 'subject-square', frameRound(subject, width, height, 1));
  return whole('subject-whole');
}

/** The longest side, in pixels, of a whole-picture plan: 1,080 across, however tall that makes it. */
export function instagramLongestEdge(plan: Pick<InstagramPlan, 'width' | 'height'>): number {
  return Math.max(plan.width, plan.height);
}
