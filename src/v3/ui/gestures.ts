/**
 * Touch and pointer gestures on a V3 picture, as pure maths so they are tested without a browser.
 *
 * One meaning per gesture, the same on Choose and Edit best (owner's gesture map): swipe left or right for the next or
 * previous photo, pinch (or Ctrl + wheel, or the + and - keys) to zoom, drag to move round a zoomed photo, double-tap
 * for 200% and back, and press and hold to see the before picture (Edit best only). Every gesture also has a visible
 * button and a key.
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
/** A swipe must travel at least this far sideways, px. */
export const SWIPE_MIN = 56;
/** ...and be clearly sideways: this many times further across than up or down. */
export const SWIPE_RATIO = 1.4;
/** ...and be quick, so a slow drag is not taken for a swipe, ms. */
export const SWIPE_MAX_MS = 800;

export const clampZoom = (scale: number) => (Number.isFinite(scale) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale)) : ZOOM_MIN);

/** The next zoom step in or out from the current scale (a pinch can leave it between steps). */
export function zoomStep(scale: number, direction: 1 | -1): number {
  const current = clampZoom(scale);
  if (direction > 0) return ZOOM_STEPS.find((step) => step > current + 0.01) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((step) => step < current - 0.01) ?? ZOOM_MIN;
}

/** A pinch: the scale at the start times how far the fingers have spread. */
export function pinchScale(startScale: number, startDistance: number, distance: number): number {
  if (!(startDistance > 0) || !(distance > 0)) return clampZoom(startScale);
  return clampZoom(startScale * (distance / startDistance));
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
 * Zoom about a point (the pinch centre, the pointer, or the double-tap) so that point stays under the finger.
 * `point` is relative to the frame's centre, px.
 */
export function zoomAbout(pan: Pan, fromScale: number, toScale: number, point: Pan): Pan {
  const from = clampZoom(fromScale);
  const to = clampZoom(toScale);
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

/** Whether a press is still a hold or tap: the finger has hardly moved. */
export const withinSlop = (dx: number, dy: number) => Math.hypot(dx, dy) <= TAP_SLOP;

/** Ctrl + wheel (a trackpad pinch on a laptop) zooms; each notch is about a tenth. */
export function wheelScale(scale: number, deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return clampZoom(scale);
  return clampZoom(scale * Math.exp(-Math.max(-50, Math.min(50, deltaY)) / 100));
}
