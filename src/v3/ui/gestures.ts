/**
 * Touch and pointer gestures on a V3 picture, as pure maths so they are tested without a browser.
 *
 * One meaning per gesture (owner's gesture map, Places spec section 2): swipe UP or DOWN for the next or previous photo
 * (Edit reads swipes with `classifyVerticalSwipe`; the sideways reading stays only for the screens that have not moved
 * over yet, and for Share's formats), pinch (or Ctrl + wheel, or the + and - keys) to zoom, drag to move round a zoomed
 * photo, double-tap or double-click for 100% (Edit) or 200% (Choose) and back, and press and hold to see the before
 * picture (Edit only). Swipes never change photo while zoomed. Every gesture also has a visible button and a key.
 */

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
/** The steps the Zoom in and Zoom out buttons (and keys) move through. */
export const ZOOM_STEPS: readonly number[] = [1, 1.5, 2, 3, 4];
/** Double-tap goes from fit to this, and back to fit. */
export const ZOOM_DOUBLE_TAP = 2;

/** A finger that moves less than this is still "holding" or "tapping", px. */
export const TAP_SLOP = 10;
/** Press this long without moving to see before, ms. */
export const HOLD_MS = 320;
/** Two taps closer together than this are a double-tap, ms. */
export const DOUBLE_TAP_MS = 300;
/** A swipe must travel at least this far, px. */
export const SWIPE_MIN = 56;
/** ...and be clearly along its axis: this many times further along it than across. */
export const SWIPE_RATIO = 1.4;
/** ...and be quick, so a slow drag is not taken for a swipe, ms. */
export const SWIPE_MAX_MS = 800;

/** A zoom kept between fit (1) and `max` (default ZOOM_MAX; the Edit canvas passes its own, up to 200% of the pixels). */
export const clampZoom = (scale: number, max = ZOOM_MAX) =>
  (Number.isFinite(scale) ? Math.min(Math.max(ZOOM_MIN, max), Math.max(ZOOM_MIN, scale)) : ZOOM_MIN);

/** The next zoom step in or out from the current scale (a pinch can leave it between steps). */
export function zoomStep(scale: number, direction: 1 | -1): number {
  const current = clampZoom(scale);
  if (direction > 0) return ZOOM_STEPS.find((step) => step > current + 0.01) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((step) => step < current - 0.01) ?? ZOOM_MIN;
}

/** A pinch: the scale at the start times how far the fingers have spread. */
export function pinchScale(startScale: number, startDistance: number, distance: number, max = ZOOM_MAX): number {
  if (!(startDistance > 0) || !(distance > 0)) return clampZoom(startScale, max);
  return clampZoom(startScale * (distance / startDistance), max);
}

export interface Pan { x: number; y: number }

/**
 * Keep a zoomed picture covering its frame: it may move at most half of the extra size each way. The picture fills
 * the frame at scale 1 (it is fitted with `object-fit: contain`, so the frame size is the limit used here).
 */
export function clampPan(pan: Pan, scale: number, frameWidth: number, frameHeight: number): Pan {
  const s = clampZoom(scale);
  const maxX = Math.max(0, ((s - 1) * frameWidth) / 2);
  const maxY = Math.max(0, ((s - 1) * frameHeight) / 2);
  const limit = (value: number, max: number) => (Number.isFinite(value) ? Math.min(max, Math.max(-max, value)) : 0);
  return { x: limit(pan.x, maxX), y: limit(pan.y, maxY) };
}

/**
 * The same for a picture of its own size inside the frame (the Edit canvas never enlarges a small picture to fit, so
 * the picture can be smaller than the frame): it may move only as far as its scaled size passes the frame each side.
 * `content` is the picture's size at fit, px.
 */
export function clampPanTo(pan: Pan, scale: number, frame: { width: number; height: number }, content: { width: number; height: number }, max = ZOOM_MAX): Pan {
  const s = clampZoom(scale, max);
  const maxX = Math.max(0, (s * content.width - frame.width) / 2);
  const maxY = Math.max(0, (s * content.height - frame.height) / 2);
  const limit = (value: number, most: number) => (Number.isFinite(value) ? Math.min(most, Math.max(-most, value)) : 0);
  return { x: limit(pan.x, maxX), y: limit(pan.y, maxY) };
}

/**
 * Zoom about a point (the pinch centre, the pointer, or the double-tap) so that point stays under the finger.
 * `point` is relative to the frame's centre, px.
 */
export function zoomAbout(pan: Pan, fromScale: number, toScale: number, point: Pan, max = ZOOM_MAX): Pan {
  const from = clampZoom(fromScale, max);
  const to = clampZoom(toScale, max);
  if (to === ZOOM_MIN) return { x: 0, y: 0 };
  const ratio = to / from;
  return { x: point.x - (point.x - pan.x) * ratio, y: point.y - (point.y - pan.y) * ratio };
}

export type SwipeResult = 'next' | 'previous' | null;

/** A one-finger flick across an unzoomed picture: left for the next photo, right for the previous one. */
export function classifySwipe(dx: number, dy: number, ms: number): SwipeResult {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || ms > SWIPE_MAX_MS) return null;
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return null;
  return dx < 0 ? 'next' : 'previous';
}

/**
 * A one-finger flick up or down across an unzoomed picture: up for the next photo, down for the previous one, like
 * turning pages in a stack. A sideways move is never a photo change here.
 */
export function classifyVerticalSwipe(dx: number, dy: number, ms: number): SwipeResult {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || ms > SWIPE_MAX_MS) return null;
  if (Math.abs(dy) < SWIPE_MIN || Math.abs(dy) < Math.abs(dx) * SWIPE_RATIO) return null;
  return dy < 0 ? 'next' : 'previous';
}

/** Which way a picture reads a swipe: 'y' (Edit, the owner's map) or 'x' (screens not moved over yet). */
export type SwipeAxis = 'x' | 'y';

export function classifySwipeOn(axis: SwipeAxis, dx: number, dy: number, ms: number): SwipeResult {
  return axis === 'y' ? classifyVerticalSwipe(dx, dy, ms) : classifySwipe(dx, dy, ms);
}

/** Whether a press is still a hold or tap: the finger has hardly moved. */
export const withinSlop = (dx: number, dy: number) => Math.hypot(dx, dy) <= TAP_SLOP;

/** Ctrl + wheel (a trackpad pinch on a laptop), or the wheel on the Edit canvas, zooms; each notch is about a tenth. */
export function wheelScale(scale: number, deltaY: number, max = ZOOM_MAX): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return clampZoom(scale, max);
  return clampZoom(scale * Math.exp(-Math.max(-50, Math.min(50, deltaY)) / 100), max);
}
