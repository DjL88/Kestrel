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

/**
 * Pinch that feels like the photo is in the fingers (owner, 1 Dec): it zooms about the fingers' midpoint and follows
 * them 1:1 inside the limits; past fit or the largest zoom it still follows, with resistance (a rubber band), instead
 * of stopping dead; on release it settles back inside, about the same point. These are the sums; `PictureFrame`
 * animates the settle (or jumps, with calm motion or reduced motion).
 */
export const RUBBER = 0.35;

/** A scale past fit or `max` follows the fingers with resistance; inside the limits it is the fingers' own scale. */
export function rubberScale(raw: number, max = ZOOM_MAX): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return ZOOM_MIN;
  if (raw < ZOOM_MIN) return ZOOM_MIN * (raw / ZOOM_MIN) ** RUBBER;
  if (raw > max) return max * (raw / max) ** RUBBER;
  return raw;
}

/** Zoom about a point with no limits (a pinch in progress keeps the point under the fingers even past fit). */
export function zoomAboutFree(pan: Pan, fromScale: number, toScale: number, point: Pan): Pan {
  const ratio = fromScale > 0 ? toScale / fromScale : 1;
  return { x: point.x - (point.x - pan.x) * ratio, y: point.y - (point.y - pan.y) * ratio };
}

/** How far the picture may move each way at `scale` (never negative). `content` as in `clampPanTo`. */
export function panLimits(scale: number, frame: { width: number; height: number }, content: { width: number; height: number } | null, max = ZOOM_MAX): Pan {
  const s = clampZoom(scale, max);
  const w = content ? s * content.width - frame.width : (s - 1) * frame.width;
  const h = content ? s * content.height - frame.height : (s - 1) * frame.height;
  return { x: Math.max(0, w / 2), y: Math.max(0, h / 2) };
}

/** Past its limit the picture still moves, less and less (the further it goes, the harder it pulls back). */
export function rubberPan(pan: Pan, limit: Pan, frame: { width: number; height: number }): Pan {
  const axis = (value: number, most: number, size: number) => {
    if (!Number.isFinite(value)) return 0;
    const over = Math.abs(value) - most;
    if (over <= 0 || !(size > 0)) return over <= 0 ? value : Math.sign(value) * most;
    return Math.sign(value) * (most + size * (1 - 1 / ((over * RUBBER) / size + 1)));
  };
  return { x: axis(pan.x, limit.x, frame.width), y: axis(pan.y, limit.y, frame.height) };
}

/** Within this of fit a release settles at fit; within this share of `snap` (Edit: 100% of the pixels) at `snap`. */
export const SETTLE_FIT = 1.04;
export const SETTLE_SNAP = 0.08;

/**
 * Where a pinch or a drag comes to rest: the scale back inside fit and `max` (a touch from fit or from `snap` lands on
 * it), zoomed about `point` (the fingers' last midpoint, from the frame's centre) so what was under them stays there,
 * then the picture kept covering the frame.
 */
export function settleZoom(
  scale: number, pan: Pan, point: Pan, frame: { width: number; height: number }, content: { width: number; height: number } | null,
  max = ZOOM_MAX, snap?: number,
): { scale: number; pan: Pan } {
  let s = clampZoom(scale, max);
  if (snap && snap > ZOOM_MIN && snap <= max && Math.abs(s / snap - 1) < SETTLE_SNAP) s = snap;
  if (s < SETTLE_FIT) return { scale: ZOOM_MIN, pan: { x: 0, y: 0 } };
  const about = zoomAboutFree(pan, scale, s, point);
  const limit = panLimits(s, frame, content, max);
  const keep = (value: number, most: number) => (Number.isFinite(value) ? Math.min(most, Math.max(-most, value)) : 0);
  return { scale: s, pan: { x: keep(about.x, limit.x), y: keep(about.y, limit.y) } };
}

/** The settle's easing: fast at first, landing softly (no overshoot past the limit it settles at). */
export const easeOutCubic = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
export const SETTLE_MS = 260;

/**
 * Swipe between photos that feels organic (owner, 1 Dec): the photo follows the finger along the swipe's axis; on
 * release a far enough drag, or a quick flick, carries on to the next photo, and anything shorter or slower springs back.
 * Toward a side with no photo the picture gives with resistance and always springs back.
 */
/** Past this share of the frame a drag carries on, however slowly it was let go. */
export const SWIPE_COMMIT_SHARE = 0.35;
/** A flick: at least this fast at release (px per ms) and this far, in the same direction. */
export const SWIPE_FLICK_SPEED = 0.45;
export const SWIPE_FLICK_MIN = 24;

/** Which way a drag along the axis points: up or left is the next photo. */
export const swipeDirection = (along: number): 'next' | 'previous' => (along < 0 ? 'next' : 'previous');

/** How far the photo follows a drag of `along` px: 1:1 toward a photo, with resistance toward an end. */
export function dragFollow(along: number, can: { next: boolean; previous: boolean }, extent: number): number {
  if (!Number.isFinite(along)) return 0;
  if (can[swipeDirection(along)]) return along;
  return rubberPan({ x: along, y: 0 }, { x: 0, y: 0 }, { width: Math.max(1, extent), height: 1 }).x;
}

/** On release: the photo to go to, or null to spring back. `velocity` is px per ms along the axis (negative is up/left). */
export function swipeRelease(
  along: number, across: number, velocity: number, extent: number, can: { next: boolean; previous: boolean },
): SwipeResult {
  if (![along, across, velocity, extent].every(Number.isFinite) || along === 0) return null;
  if (Math.abs(across) > Math.abs(along)) return null;
  const direction = swipeDirection(along);
  if (!can[direction]) return null;
  const far = Math.abs(along) >= Math.max(SWIPE_MIN, extent * SWIPE_COMMIT_SHARE);
  const flick = Math.abs(velocity) >= SWIPE_FLICK_SPEED && Math.sign(velocity) === Math.sign(along) && Math.abs(along) >= SWIPE_FLICK_MIN;
  return far || flick ? direction : null;
}

/** The release speed from recent samples (time ms, position px): over the last ~80 ms, px per ms. */
export function releaseVelocity(samples: readonly { t: number; at: number }[], windowMs = 80): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  // The earliest sample inside the window; when a busy page delivered the last moves together (the same time), reach
  // back to the one before, so a flick never reads as standing still.
  let i = samples.findIndex((s) => last.t - s.t <= windowMs);
  while (i > 0 && last.t - samples[i].t <= 0) i -= 1;
  const first = samples[Math.max(0, i)];
  const dt = last.t - first.t;
  return dt > 0 ? (last.at - first.at) / dt : 0;
}

/** One step of the spring that brings a photo home (px, px/s, s): a little bounce, then still. */
export const SPRING = { stiffness: 420, damping: 26 };
export function springStep(x: number, v: number, dt: number, spring = SPRING): { x: number; v: number; done: boolean } {
  const a = -spring.stiffness * x - spring.damping * v;
  const nv = v + a * dt;
  const nx = x + nv * dt;
  const done = Math.abs(nx) < 0.5 && Math.abs(nv) < 8;
  return { x: done ? 0 : nx, v: done ? 0 : nv, done };
}
