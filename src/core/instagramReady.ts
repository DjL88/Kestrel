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
 *  3. Otherwise the whole picture is kept at its own shape: a subject is never cut to fit a format. That holds for a
 *     picture taller than Instagram shows too (taller than 3:4, as an upright 2:3 camera frame is): Instagram's own
 *     3:4 trim keeps more of a tall subject than a 4:5 frame would, so the picture goes whole and the words say that
 *     Instagram will trim it.
 *  4. With no known subject nothing is guessed: the whole picture is kept, unless it is taller than Instagram shows,
 *     and then the middle 4:5 is used.
 *
 * "The subject" may be more than one thing: two birds on a branch are framed together (subjectsToHold).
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
  /** True when a whole picture is taller than Instagram shows, so Instagram itself will trim top and bottom. Said, never hidden. */
  tallerThanInstagram: boolean;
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

/** One thing a detector found that a photo could be about, with its box in fractions of the picture. */
export interface SeenSubject { box: SubjectFractions; score: number; kind: SubjectKind }
export type SubjectKind = 'person' | 'vehicle' | 'animal';

/**
 * What kind of subject a detector class is (the detector's numbering is COCO's), or null for a thing a photo is not
 * framed round: a bench or a plant pot is not a subject.
 */
export function subjectKindOf(classId: number): SubjectKind | null {
  if (classId === 0) return 'person';
  if (Number.isInteger(classId) && classId >= 1 && classId <= 8) return 'vehicle'; // bicycle, car, motorcycle, aeroplane, bus, train, lorry, boat
  if (Number.isInteger(classId) && classId >= 14 && classId <= 23) return 'animal'; // bird, cat, dog, horse, sheep, cow, elephant, bear, zebra, giraffe
  return null;
}

/** How sure a detector must be of the main subject before a photo is framed round it. */
export const SUBJECT_CONFIDENT = 0.5;
/** How sure it must be of a companion. Lower on purpose: taking one in only widens the frame, which cuts nothing. */
export const COMPANION_CONFIDENT = 0.3;
/** Another subject joins the main one when its box has at least this share of the main one's area. */
export const COMPANION_AREA = 0.2;
/** A thing of another kind joins only when at least this share of it lies on the main subject (a rider on a horse). */
const COMPANION_OVERLAP = 0.25;

const area = (box: SubjectFractions) => Math.max(0, box.x1 - box.x0) * Math.max(0, box.y1 - box.y0);

/**
 * The box the frame must hold, from the people, vehicles and animals a detector found, most important first (the
 * detector's own order). The first is the main subject, and it must be a confident find: when it is not, nothing is
 * guessed and null is returned, even if something lesser was found with confidence. Others join it when they are
 * not much smaller and are either the same kind of thing (a second bird, the rest of a formation) or lying on it
 * (a rider on a horse, a falconer's bird). A small thing in the background never widens the frame.
 */
export function subjectsToHold(found: readonly SeenSubject[]): SubjectFractions | null {
  const main = found[0];
  if (!main || !finite(main.score) || main.score < SUBJECT_CONFIDENT || !usableBox(main.box)) return null;
  const hold = { ...main.box };
  const mainArea = area(main.box);
  for (const other of found.slice(1)) {
    if (!finite(other.score) || other.score < COMPANION_CONFIDENT || !usableBox(other.box)) continue;
    if (area(other.box) < mainArea * COMPANION_AREA) continue;
    if (other.kind !== main.kind) {
      const shared = Math.max(0, Math.min(main.box.x1, other.box.x1) - Math.max(main.box.x0, other.box.x0))
        * Math.max(0, Math.min(main.box.y1, other.box.y1) - Math.max(main.box.y0, other.box.y0));
      if (shared < area(other.box) * COMPANION_OVERLAP) continue;
    }
    hold.x0 = Math.min(hold.x0, other.box.x0); hold.y0 = Math.min(hold.y0, other.box.y0);
    hold.x1 = Math.max(hold.x1, other.box.x1); hold.y1 = Math.max(hold.y1, other.box.y1);
  }
  return hold;
}

/** The shape and framing for one picture. `width` and `height` are the framed picture's own pixels (any scale). */
export function planInstagram(input: { width: number; height: number; subject?: SubjectFractions | null }): InstagramPlan | null {
  const { width, height } = input;
  if (!finite(width) || !finite(height) || width <= 0 || height <= 0) return null;
  const pictureAspect = width / height;
  const whole = (reason: InstagramReason): InstagramPlan => ({
    shape: 'whole', reason, aspect: pictureAspect, width: INSTAGRAM_WIDTH, height: Math.max(1, Math.round(INSTAGRAM_WIDTH / pictureAspect)),
    rect: null, widerThanInstagram: pictureAspect > INSTAGRAM_WIDEST + 1e-6, tallerThanInstagram: pictureAspect < INSTAGRAM_TALLEST - 1e-6,
  });
  const framed = (shape: 'portrait' | 'square', reason: InstagramReason, rect: SubjectFractions | null): InstagramPlan => ({
    shape, reason, aspect: shape === 'portrait' ? PORTRAIT_ASPECT : 1,
    ...(shape === 'portrait' ? INSTAGRAM_PORTRAIT : INSTAGRAM_SQUARE), rect, widerThanInstagram: false, tallerThanInstagram: false,
  });
  const subject = usableBox(input.subject) ? input.subject : null;
  // Taller than the feed shows. With no subject the middle 4:5 is used. A subject that fits 4:5 is framed like any
  // other (below). One that does not fit is never cut here: the picture goes whole, and Instagram's own 3:4 trim,
  // which keeps more of it than 4:5 would, is said in words.
  if (!subject) return pictureAspect < INSTAGRAM_TALLEST - 1e-6 ? framed('portrait', 'too-tall', null) : whole('no-subject');
  if (fits(subject, pictureAspect, PORTRAIT_ASPECT)) return framed('portrait', 'subject-portrait', frameRound(subject, width, height, PORTRAIT_ASPECT));
  if (fits(subject, pictureAspect, 1)) return framed('square', 'subject-square', frameRound(subject, width, height, 1));
  return whole('subject-whole');
}

/** The longest side, in pixels, of a whole-picture plan: 1,080 across, however tall that makes it. */
export function instagramLongestEdge(plan: Pick<InstagramPlan, 'width' | 'height'>): number {
  return Math.max(plan.width, plan.height);
}
