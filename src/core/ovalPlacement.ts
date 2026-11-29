/**
 * Where a new oval mask starts, in the mask's own units: positions 0 to 1 across the framed photo, radii in widths of
 * the photo (as `maskTypes.ts`). A new oval is SMALL (the owner's use case is an eye), centred where the person clicked
 * or tapped, or in the middle of what is on screen; never the middle of a zoomed-in photo's far-away centre.
 */

export interface OvalGeometry { cx: number; cy: number; rx: number; ry: number; angle: number }
export interface Point { x: number; y: number }
export interface Box { x: number; y: number; width: number; height: number }

/** The oval's width, as a share of the photo's shorter side. */
export const DEFAULT_OVAL_SHARE = 0.12;
/** An oval drawn smaller than this (in widths) is a click, not a drag: it gets the default size there. */
export const MIN_DRAWN_RADIUS = 0.004;
/** The smallest radius the panel and the renderer accept comfortably (the sliders start at 0.01). */
export const MIN_RADIUS = 0.004;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const round4 = (value: number) => Math.round(value * 10000) / 10000;

/**
 * The default small oval centred on `at` (0 to 1 across the photo; the middle when none), for a photo whose height is
 * `aspect` times its width. Its full width is DEFAULT_OVAL_SHARE of the shorter side, a little wider than tall.
 */
export function defaultOval(aspect: number, at: Point | null = null, share = DEFAULT_OVAL_SHARE): OvalGeometry {
  const shorter = Math.min(1, Number.isFinite(aspect) && aspect > 0 ? aspect : 1);
  const rx = round4(Math.max(MIN_RADIUS, (share * shorter) / 2));
  const ry = round4(Math.max(MIN_RADIUS, rx * 0.8));
  return { cx: round4(clamp(at?.x ?? 0.5, 0, 1)), cy: round4(clamp(at?.y ?? 0.5, 0, 1)), rx, ry, angle: 0 };
}

/**
 * The oval drawn by dragging from `from` to `to` (0 to 1 across the photo): the drag is the oval's bounding box.
 * Null for a click or a drag too small to be a shape, so the caller uses the default size there.
 */
export function ovalFromDrag(from: Point, to: Point, aspect: number): OvalGeometry | null {
  if (![from.x, from.y, to.x, to.y].every(Number.isFinite) || !(aspect > 0)) return null;
  const rx = Math.abs(to.x - from.x) / 2;
  const ry = (Math.abs(to.y - from.y) * aspect) / 2;
  if (rx < MIN_DRAWN_RADIUS || ry < MIN_DRAWN_RADIUS) return null;
  return {
    cx: round4(clamp((from.x + to.x) / 2, 0, 1)), cy: round4(clamp((from.y + to.y) / 2, 0, 1)),
    rx: round4(clamp(rx, MIN_RADIUS, 1)), ry: round4(clamp(ry, MIN_RADIUS, 1)), angle: 0,
  };
}

/** An oval round a box (a detected subject), with a little room: the person's choice, never the silent default. */
export function ovalFitToBox(box: Box, aspect: number, room = 1.1): OvalGeometry | null {
  if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || !(box.width > 0 && box.height > 0) || !(aspect > 0)) return null;
  // An ellipse through a box's corners is the box scaled by the square root of two.
  const rx = (box.width / 2) * Math.SQRT2 * room;
  const ry = ((box.height * aspect) / 2) * Math.SQRT2 * room;
  return {
    cx: round4(clamp(box.x + box.width / 2, 0, 1)), cy: round4(clamp(box.y + box.height / 2, 0, 1)),
    rx: round4(clamp(rx, MIN_RADIUS, 1)), ry: round4(clamp(ry, MIN_RADIUS, 1)), angle: 0,
  };
}

/**
 * The middle of what a person sees: the overlap of the view and the picture, as a point 0 to 1 across the picture, or
 * null when none of the picture is in view. Both boxes are in the same (screen) coordinates.
 */
export function visibleCentre(view: Box, picture: Box): Point | null {
  if (!(picture.width > 0 && picture.height > 0 && view.width > 0 && view.height > 0)) return null;
  const left = Math.max(view.x, picture.x);
  const top = Math.max(view.y, picture.y);
  const right = Math.min(view.x + view.width, picture.x + picture.width);
  const bottom = Math.min(view.y + view.height, picture.y + picture.height);
  if (!(right > left && bottom > top)) return null;
  return { x: clamp(((left + right) / 2 - picture.x) / picture.width, 0, 1), y: clamp(((top + bottom) / 2 - picture.y) / picture.height, 0, 1) };
}

/** A click on an eye starts a smaller oval still: half the default, about 6% of the shorter side across. */
export const EYE_CLICK_SHARE = 0.06;

/**
 * A small round oval over a detected eye. `eye` is the finder's centre (0 to 1 across the photo) and its radius as a share
 * of the photo's width. The oval is a little larger than the finder's spot, so it takes in the eyelid ring and catchlight;
 * kept between 0.5% and 6% of the width. The person can always move, resize and feather it.
 */
export function eyeOval(eye: { x: number; y: number; radius: number }, aspect: number): OvalGeometry | null {
  if (![eye.x, eye.y, eye.radius].every(Number.isFinite) || eye.radius <= 0 || !(aspect > 0)) return null;
  if (eye.x < 0 || eye.x > 1 || eye.y < 0 || eye.y > 1) return null;
  const rx = round4(clamp(eye.radius * 1.5, 0.005, 0.06));
  return { cx: round4(eye.x), cy: round4(eye.y), rx, ry: rx, angle: 0 };
}
