/**
 * A picture the person can handle directly, the same on Choose (large view) and Edit:
 * - swipe for the next or previous photo (touch and pen; mouse users have the buttons and arrow keys). Edit and Choose's
 *   large view read up and down (`swipeAxis='y'`, the owner's map). Never while zoomed. The photo follows the finger;
 *   let go far enough, or with a quick flick, and it carries on to the next photo, which springs into place; a short
 *   or slow swipe springs back (owner, 1 Dec). With calm motion or reduced motion each is a jump;
 * - pinch, or Ctrl + wheel (a laptop trackpad pinch), to zoom; Edit's canvas also zooms with the plain wheel. A pinch
 *   holds the photo in the fingers: it zooms about their midpoint 1:1, gives with resistance past fit, the largest zoom
 *   and the edges, and on release settles back (on fit or 100% when near them), eased, or a jump with calm motion;
 * - drag to move round a zoomed photo (and with Space held, as in V2);
 * - double-tap (double-click with a mouse) to zoom in and back to fit (Edit: 100% of the pixels; Choose: 200%);
 * - press and hold to see the before picture, where the screen offers one (release to go back);
 * - a two-finger tap (both fingers down together, still, and lifted quickly) for full screen, where the screen offers it
 *   (owner, 1 Dec: in place of the three-finger tap V2 planned, which iOS and Android keep for themselves).
 * Each touch gesture follows its switch in Settings › Gestures (swipe, pinch, double-tap, hold, two-finger tap); the buttons, keys,
 * the wheel and a mouse double-click always work.
 * Nothing is drawn over the picture: zoom level, Before/After and hints are shown by the caller beside it.
 * The maths is in `gestures.ts` (and `canvasView.ts` for Edit); this file only turns pointer events into it.
 */
import { capturePointer } from './input/capture';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  DOUBLE_TAP_MS, HOLD_MS, SETTLE_MS, ZOOM_DOUBLE_TAP, ZOOM_MAX, ZOOM_MIN, clampPan, clampPanTo, clampZoom, dragFollow, easeOutCubic,
  panLimits, releaseVelocity, rubberPan, rubberScale, settleZoom, springStep, swipeRelease, wheelScale, withinSlop, zoomAbout, zoomAboutFree,
  zoomStep, type Pan, type SwipeAxis,
} from './gestures';
import { Icon } from './Icons';
import { FIT, carriedZoom, type Zoom } from './zoomCarry';
import { useV3Settings } from './settings';
import { useReducedMotion } from './useMedia';

export type { Zoom };
export { FIT };
/** How long after the last pan or zoom step the picture counts as settled (and is redrawn sharp). */
const MOVING_SETTLE_MS = 200;

/** Zoom state for the photo `key`: fit for a new photo, or the last photo's zoom with `carry` (see `carriedZoom`). */
export function useZoom(key: string | null, carry = false): [Zoom, (next: Zoom | ((current: Zoom) => Zoom)) => void] {
  const [zoom, setZoom] = useState<{ key: string | null; value: Zoom }>({ key, value: FIT });
  const value = carriedZoom(zoom, key, carry);
  const set = useCallback((next: Zoom | ((current: Zoom) => Zoom)) => {
    setZoom((current) => {
      const base = carriedZoom(current, key, carry);
      return { key, value: typeof next === 'function' ? next(base) : next };
    });
  }, [key, carry]);
  return [value, set];
}

interface Track {
  pointers: Map<number, { x: number; y: number }>;
  start: { x: number; y: number; t: number; type: string } | null;
  multi: boolean;
  moved: boolean;
  holding: boolean;
  holdTimer: number;
  pinch: { distance: number; scale: number; mid: Pan; pan: Pan } | null;
  /** A touch pinch or pan has the picture loose (it may be past a limit): it settles when the last finger lifts. */
  loose: boolean;
  /** This gesture pinched (so the release may land on fit or 100%), and where the fingers last were. */
  pinched: boolean;
  lastMid: Pan | null;
  /** The zoom this gesture last set (React's render can lag behind it when the page is busy). */
  view: Zoom | null;
  /** The drag along the swipe's axis, for the release speed; and where the photo was when this touch caught it. */
  samples: { t: number; at: number }[];
  slideBase: number;
  /** A two-finger tap in the making: when the second finger landed, and where each finger started. */
  twoTap: { t: number; ok: boolean; from: Map<number, { x: number; y: number }> } | null;
  panStart: Pan;
  lastTap: { t: number; x: number; y: number } | null;
}

const BOTH_WAYS = { next: true, previous: true } as const;
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export function PictureFrame({
  zoom, onZoom, onSwipe, onHold, className = '', busy, aspect, children, swipeAxis = 'x', maxScale = ZOOM_MAX, content = null,
  wheelZooms = false, doubleTapScale, panHeld = false, frameRef, testId, ignorePointerTypes, screen, over, canSwipe = BOTH_WAYS, onTwoFingerTap,
}: {
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  onSwipe?: (direction: 'next' | 'previous') => void;
  onHold?: (on: boolean) => void;
  className?: string;
  busy?: boolean;
  /** The picture's width / height, so a phone can size the frame to the photo instead of leaving empty bands. */
  aspect?: number;
  children: ReactNode;
  /**
   * Drawn in screen space above the zoomed picture, not scaled with it: Edit's 100% detail, copied pixel for pixel onto
   * whole device pixels (a scaled layer is resampled at fractional device positions, which blurs single-pixel detail).
   */
  screen?: ReactNode;
  /** Zoomed with the picture like `children`, but above `screen`: marks, the grid and the compare line stay on top. */
  over?: ReactNode;
  /** 'y': swipe up for the next photo, down for the previous (Edit). 'x': sideways. */
  swipeAxis?: SwipeAxis;
  /** Whether there is a photo each way: toward an end the photo gives with resistance and springs back. */
  canSwipe?: { next: boolean; previous: boolean };
  /** A two-finger tap on the photo (Edit: full screen on and off). */
  onTwoFingerTap?: () => void;
  /** The largest scale (fit = 1). Edit passes its own: up to 400% of the original's pixels. */
  maxScale?: number;
  /** The picture's fitted size in px when it may be smaller than the frame (Edit never enlarges a small picture to fit). */
  content?: { width: number; height: number } | null;
  /** The plain wheel zooms too (the V2 canvas), not only Ctrl + wheel. */
  wheelZooms?: boolean;
  /** Double-click or double-tap goes from fit to this scale, else 200% of fit. */
  doubleTapScale?: number;
  /** Space is held: a drag only pans and never holds for before. */
  panHeld?: boolean;
  frameRef?: (element: HTMLDivElement | null) => void;
  testId?: string;
  /** Pointer types a tool on the photo takes (a pen painting a brush mask): they never pan, zoom, swipe or hold. */
  ignorePointerTypes?: readonly string[];
}) {
  const frame = useRef<HTMLDivElement | null>(null);
  const track = useRef<Track>({
    pointers: new Map(), start: null, multi: false, moved: false, holding: false, holdTimer: 0, pinch: null,
    loose: false, pinched: false, lastMid: null, view: null, samples: [], slideBase: 0, twoTap: null, panStart: { x: 0, y: 0 }, lastTap: null,
  });
  // How far the picture follows a finger before it lets go (a hint that a swipe is coming), px.
  const [slide, setSlide] = useState(0);
  const { gestures, calmMotion } = useV3Settings();
  const reducedMotion = useReducedMotion();
  const calm = calmMotion || reducedMotion;
  const latest = useRef({ zoom, onZoom, onSwipe, onHold, swipeAxis, maxScale, content, wheelZooms, doubleTapScale, panHeld, gestures, calm, canSwipe, onTwoFingerTap });
  latest.current = { zoom, onZoom, onSwipe, onHold, swipeAxis, maxScale, content, wheelZooms, doubleTapScale, panHeld, gestures, calm, canSwipe, onTwoFingerTap };

  // The swipe's slide: where the photo is along the axis, moved by the finger, a spring home, or carrying on.
  const slideNow = useRef(0);
  const sliding = useRef<number | null>(null);
  const moveSlide = (value: number) => { slideNow.current = value; setSlide(value); };
  const stopSlide = () => { if (sliding.current !== null) cancelAnimationFrame(sliding.current); sliding.current = null; };
  /** Springs the photo home from where it is (velocity px/s); a jump with calm motion. */
  const springHome = (velocity: number, from = slideNow.current) => {
    stopSlide();
    if (latest.current.calm || typeof requestAnimationFrame !== 'function' || (Math.abs(from) < 0.5 && Math.abs(velocity) < 8)) { moveSlide(0); return; }
    let x = from, v = velocity, last = performance.now();
    const step = (now: number) => {
      // Real time, in steps of at most 16 ms (a slow frame does not slow the spring down, nor make it unstable).
      let left = Math.min(120, Math.max(1, now - last)), done = false;
      last = now;
      while (left > 0 && !done) {
        const dt = Math.min(16, left);
        left -= dt;
        const next = springStep(x, v, dt / 1000);
        x = next.x; v = next.v; done = next.done;
      }
      moveSlide(x);
      sliding.current = done ? null : requestAnimationFrame(step);
    };
    sliding.current = requestAnimationFrame(step);
  };
  /** Carries the photo on off the frame at the finger's speed, shows the next one, and springs it in from the other side. */
  const carryOn = (direction: 'next' | 'previous', velocity: number, extent: number) => {
    stopSlide();
    const go = () => latest.current.onSwipe?.(direction);
    if (latest.current.calm || typeof requestAnimationFrame !== 'function') { moveSlide(0); go(); return; }
    const sign = direction === 'next' ? -1 : 1;
    const from = slideNow.current, to = sign * extent;
    const ms = Math.min(220, Math.max(90, Math.abs(to - from) / Math.max(1.2, Math.abs(velocity) / 1000)));
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      if (k < 1) { moveSlide(from + (to - from) * k); sliding.current = requestAnimationFrame(step); return; }
      // The next photo comes in from the other side, a third of the way, and springs into place.
      go();
      moveSlide(-sign * extent * 0.3);
      springHome(sign * 600);
    };
    sliding.current = requestAnimationFrame(step);
  };

  const size = () => {
    const rect = frame.current?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0, left: rect?.left ?? 0, top: rect?.top ?? 0 };
  };
  /** A point on screen, relative to the frame's centre. */
  const fromCentre = (x: number, y: number): Pan => {
    const box = size();
    return { x: x - box.left - box.width / 2, y: y - box.top - box.height / 2 };
  };
  const apply = useCallback((scale: number, pan: Pan) => {
    const box = size();
    const { maxScale: most, content: inner } = latest.current;
    const s = clampZoom(scale, most);
    const kept = inner ? clampPanTo(pan, s, box, inner, most) : clampPan(pan, s, box.width, box.height);
    latest.current.onZoom({ scale: s, pan: s <= ZOOM_MIN ? { x: 0, y: 0 } : kept });
  }, []);

  // The settle after a pinch or a touch pan: eased into place over SETTLE_MS, or a jump with calm or reduced motion.
  const settling = useRef<number | null>(null);
  const stopSettle = () => { if (settling.current !== null) cancelAnimationFrame(settling.current); settling.current = null; };
  const settleTo = (target: Zoom, from: Zoom) => {
    stopSettle();
    const same = Math.abs(from.scale - target.scale) < 1e-4 && Math.abs(from.pan.x - target.pan.x) < 0.5 && Math.abs(from.pan.y - target.pan.y) < 0.5;
    if (latest.current.calm || same || typeof requestAnimationFrame !== 'function') { latest.current.onZoom(target); return; }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = easeOutCubic((now - t0) / SETTLE_MS);
      const mix = (a: number, b: number) => a + (b - a) * k;
      latest.current.onZoom(k >= 1 ? target : { scale: mix(from.scale, target.scale), pan: { x: mix(from.pan.x, target.pan.x), y: mix(from.pan.y, target.pan.y) } });
      settling.current = k >= 1 ? null : requestAnimationFrame(step);
    };
    settling.current = requestAnimationFrame(step);
  };
  /** Where a loose picture comes to rest: inside fit and the largest zoom (a pinch may land on fit or 100%), covering the frame. */
  const settleLoose = () => {
    const t = track.current;
    if (!t.loose) return;
    t.loose = false;
    const box = size();
    const { maxScale: most, content: inner, doubleTapScale: snap } = latest.current;
    const current = t.view ?? latest.current.zoom;
    t.view = null;
    if (t.pinched) {
      settleTo(settleZoom(current.scale, current.pan, t.lastMid ?? { x: 0, y: 0 }, box, inner, most, snap), current);
    } else {
      const limit = panLimits(current.scale, box, inner, most);
      const keep = (value: number, m: number) => Math.min(m, Math.max(-m, value));
      settleTo({ scale: current.scale, pan: { x: keep(current.pan.x, limit.x), y: keep(current.pan.y, limit.y) } }, current);
    }
    t.pinched = false;
  };

  const endHold = () => {
    const t = track.current;
    window.clearTimeout(t.holdTimer);
    if (t.holding) { t.holding = false; latest.current.onHold?.(false); }
  };

  // Ctrl + wheel is how a laptop trackpad reports a pinch. It needs a non-passive listener to stop the page zooming.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !latest.current.wheelZooms) return;
      event.preventDefault();
      const { zoom: current, maxScale: most } = latest.current;
      const next = wheelScale(current.scale, event.deltaY, most);
      apply(next, zoomAbout(current.pan, current.scale, next, fromCentre(event.clientX, event.clientY), most));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [apply]);

  useEffect(() => () => { window.clearTimeout(track.current.holdTimer); stopSettle(); stopSlide(); }, []);

  const ignored = (event: ReactPointerEvent<HTMLDivElement>) => Boolean(ignorePointerTypes?.includes(event.pointerType));
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    if (ignored(event)) return;
    const t = track.current;
    capturePointer(event.currentTarget, event.pointerId);
    // A finger catches a settling or sliding picture where it is.
    stopSettle();
    stopSlide();
    t.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (t.pointers.size === 1) {
      t.start = { x: event.clientX, y: event.clientY, t: event.timeStamp, type: event.pointerType };
      t.multi = false;
      t.moved = false;
      t.panStart = latest.current.zoom.pan;
      t.samples = [{ t: event.timeStamp, at: 0 }];
      t.twoTap = null;
      t.slideBase = slideNow.current;
      window.clearTimeout(t.holdTimer);
      if (latest.current.onHold && !latest.current.panHeld && latest.current.gestures.hold) {
        t.holdTimer = window.setTimeout(() => {
          if (t.pointers.size === 1 && !t.moved && !t.multi) { t.holding = true; latest.current.onHold?.(true); }
        }, HOLD_MS);
      }
    } else if (t.pointers.size > 2 && t.twoTap) {
      t.twoTap.ok = false;
    } else if (t.pointers.size === 2) {
      t.multi = true;
      endHold();
      springHome(0);
      // Both fingers down together (within 250 ms) may be a two-finger tap.
      t.twoTap = t.start && event.timeStamp - t.start.t < 250 && !t.moved
        ? { t: event.timeStamp, ok: true, from: new Map(t.pointers) } : null;
      const [a, b] = [...t.pointers.values()];
      const current = t.view ?? latest.current.zoom;
      t.pinch = { distance: distance(a, b), scale: current.scale, mid: fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2), pan: current.pan };
      t.lastMid = t.pinch.mid;
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const t = track.current;
    if (!t.pointers.has(event.pointerId)) return;
    t.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const from = t.twoTap?.from.get(event.pointerId);
    if (t.twoTap && from && !withinSlop(event.clientX - from.x, event.clientY - from.y)) t.twoTap.ok = false;
    if (t.pointers.size >= 2 && t.pinch) {
      if (!latest.current.gestures.pinch) return; // Pinch is off: two fingers do nothing (the zoom buttons still work).
      // The photo is in the fingers: the scale is theirs (1:1) about their midpoint, and the picture moves with that
      // midpoint; past fit or the largest zoom, and past the edges, it follows with resistance and settles on release.
      const [a, b] = [...t.pointers.values()];
      const { maxScale: most, content: inner } = latest.current;
      const raw = t.pinch.distance > 0 ? t.pinch.scale * (distance(a, b) / t.pinch.distance) : t.pinch.scale;
      const next = rubberScale(raw, most);
      const mid = fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2);
      const about = zoomAboutFree(t.pinch.pan, t.pinch.scale, next, t.pinch.mid);
      const box = size();
      const pan = rubberPan({ x: about.x + (mid.x - t.pinch.mid.x), y: about.y + (mid.y - t.pinch.mid.y) }, panLimits(next, box, inner, most), box);
      t.loose = true;
      t.pinched = true;
      t.lastMid = mid;
      t.view = { scale: next, pan };
      latest.current.onZoom(t.view);
      return;
    }
    if (!t.start || t.multi) return;
    const dx = event.clientX - t.start.x;
    const dy = event.clientY - t.start.y;
    if (!withinSlop(dx, dy)) {
      t.moved = true;
      window.clearTimeout(t.holdTimer);
    }
    if (t.holding) return;
    const current = t.view ?? latest.current.zoom;
    if (t.start.type !== 'mouse' && (t.loose || current.scale > ZOOM_MIN)) {
      // A finger pans a zoomed photo (or one still loose after a pinch) with the same give at the edges.
      if (t.moved || t.loose) {
        const box = size();
        const { maxScale: most, content: inner } = latest.current;
        t.loose = true;
        t.lastMid = fromCentre(event.clientX, event.clientY);
        t.view = { scale: current.scale, pan: rubberPan({ x: t.panStart.x + dx, y: t.panStart.y + dy }, panLimits(current.scale, box, inner, most), box) };
        latest.current.onZoom(t.view);
      }
    } else if (current.scale > ZOOM_MIN) {
      if (t.moved) apply(current.scale, { x: t.panStart.x + dx, y: t.panStart.y + dy });
    } else if (latest.current.onSwipe && latest.current.gestures.swipe && t.start.type !== 'mouse' && t.moved) {
      // The photo follows the finger along the axis (1:1 toward a photo, with resistance toward an end).
      const along = latest.current.swipeAxis === 'y' ? dy : dx;
      const across = latest.current.swipeAxis === 'y' ? dx : dy;
      t.samples.push({ t: event.timeStamp, at: along });
      if (t.samples.length > 16) t.samples.splice(1, 1); // keep the touch-down point
      const box = size();
      const extent = latest.current.swipeAxis === 'y' ? box.height : box.width;
      moveSlide(Math.abs(along) > Math.abs(across) ? dragFollow(t.slideBase + along, latest.current.canSwipe, extent) : t.slideBase);
    }
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const t = track.current;
    if (!t.pointers.has(event.pointerId)) return;
    t.pointers.delete(event.pointerId);
    if (t.pointers.size === 1) {
      // One finger left after a pinch: carry on panning from here, never swipe.
      const [rest] = [...t.pointers.values()];
      t.pinch = null;
      t.start = t.start && { ...t.start, x: rest.x, y: rest.y };
      t.panStart = (t.view ?? latest.current.zoom).pan;
      return;
    }
    if (t.pointers.size > 0) return;
    const start = t.start;
    const wasHolding = t.holding;
    endHold();
    t.pinch = null;
    settleLoose();
    const twoTap = t.twoTap;
    t.twoTap = null;
    if (!cancelled && twoTap?.ok && event.timeStamp - twoTap.t < 350 && latest.current.gestures.twoFingerTap && latest.current.onTwoFingerTap) {
      // A two-finger tap: whatever the two fingers nudged settles back first (above), then full screen.
      springHome(0);
      latest.current.onTwoFingerTap();
      return;
    }
    if (cancelled || !start || t.multi || wasHolding) { springHome(0); return; }
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const ms = event.timeStamp - start.t;
    const { zoom: current, onSwipe } = latest.current;
    if (start.type !== 'mouse' && current.scale <= ZOOM_MIN && onSwipe && latest.current.gestures.swipe && t.moved) {
      // Far enough, or a quick flick: on to that photo. Shorter or slower: back home on a spring.
      const along = latest.current.swipeAxis === 'y' ? dy : dx;
      const across = latest.current.swipeAxis === 'y' ? dx : dy;
      t.samples.push({ t: event.timeStamp, at: along });
      const velocity = releaseVelocity(t.samples);
      const box = size();
      const extent = latest.current.swipeAxis === 'y' ? box.height : box.width;
      const swipe = swipeRelease(along, across, velocity, extent, latest.current.canSwipe);
      t.lastTap = null;
      if (swipe) carryOn(swipe, velocity * 1000, extent);
      else springHome(velocity * 1000);
      return;
    }
    if (slideNow.current !== 0) springHome(0);
    // A double-tap (touch and pen) zooms in about the finger, or back to fit. Mice use double-click below.
    if (start.type !== 'mouse' && latest.current.gestures.doubleTap && withinSlop(dx, dy) && ms < 300) {
      const last = t.lastTap;
      if (last && event.timeStamp - last.t < DOUBLE_TAP_MS && withinSlop(event.clientX - last.x, event.clientY - last.y)) {
        t.lastTap = null;
        toggleZoom(event.clientX, event.clientY);
      } else {
        t.lastTap = { t: event.timeStamp, x: event.clientX, y: event.clientY };
      }
    }
  };

  const toggleZoom = (x: number, y: number) => {
    const { zoom: current, doubleTapScale: target, maxScale: most } = latest.current;
    const to = Math.max(ZOOM_MIN, target ?? ZOOM_DOUBLE_TAP);
    if (current.scale > ZOOM_MIN + 0.001 || to <= ZOOM_MIN + 0.001) apply(ZOOM_MIN, { x: 0, y: 0 });
    else apply(to, zoomAbout(current.pan, current.scale, to, fromCentre(x, y), most));
  };

  const zoomed = zoom.scale > ZOOM_MIN;
  const x = zoomed ? zoom.pan.x : swipeAxis === 'x' ? slide : 0;
  const y = zoomed ? zoom.pan.y : swipeAxis === 'y' ? slide : 0;
  // Promoted to its own layer only while it moves (v3.css): at rest the picture is redrawn at the zoom, never stretched.
  const layer = useRef<HTMLDivElement | null>(null);
  const settle = useRef<number | null>(null);
  useEffect(() => {
    const element = layer.current;
    if (!element) return undefined;
    element.classList.add('is-moving');
    if (settle.current !== null) window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => { settle.current = null; element.classList.remove('is-moving'); }, MOVING_SETTLE_MS);
    return undefined;
  }, [x, y, zoom.scale]);
  useEffect(() => () => { if (settle.current !== null) window.clearTimeout(settle.current); }, []);
  return (
    <div
      ref={(element) => { frame.current = element; frameRef?.(element); }}
      className={`v3-frame${zoomed ? ' is-zoomed' : ''}${panHeld ? ' is-pan-held' : ''} ${className}`}
      aria-busy={busy}
      data-testid={testId}
      style={{
        touchAction: zoomed || swipeAxis === 'y' ? 'none' : 'pan-y',
        ...(aspect && Number.isFinite(aspect) ? { ['--v3-aspect' as string]: String(aspect) } : {}),
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => onPointerEnd(event, false)}
      onPointerCancel={(event) => onPointerEnd(event, true)}
      onLostPointerCapture={(event) => onPointerEnd(event, true)}
      // A mouse double-click only: a touch or pen double-tap is handled above (and follows its switch), and the browser's
      // own dblclick after one would toggle the zoom a second time, back to fit.
      onDoubleClick={(event) => { if ((track.current.start?.type ?? 'mouse') === 'mouse') toggleZoom(event.clientX, event.clientY); }}
      onContextMenu={(event) => { if (onHold) event.preventDefault(); }}
      onDragStart={(event) => event.preventDefault()}
    >
      <div ref={layer} className="v3-zoom-layer" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom.scale})` }}>
        {children}
      </div>
      {screen}
      {over && <div className="v3-zoom-layer v3-zoom-over" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom.scale})` }}>{over}</div>}
    </div>
  );
}

/** Zoom out, the zoom level in words, zoom in and fit: the buttons behind pinch and double-tap, beside the picture. */
export function ZoomControls({ zoom, onZoom, label, zoomInLabel, zoomOutLabel, fitLabel, keys }: {
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  label: string;
  zoomInLabel: string;
  zoomOutLabel: string;
  fitLabel: string;
  keys?: { in: string; out: string; fit?: string };
}) {
  const step = (direction: 1 | -1) => {
    const scale = zoomStep(zoom.scale, direction);
    onZoom(scale <= ZOOM_MIN ? FIT : { scale, pan: { x: zoom.pan.x * (scale / zoom.scale), y: zoom.pan.y * (scale / zoom.scale) } });
  };
  return (
    <div className="v3-zoom" role="group" aria-label={label}>
      <button type="button" className="v3-icon-button" aria-label={zoomOutLabel} title={zoomOutLabel} aria-keyshortcuts={keys?.out}
        disabled={zoom.scale <= ZOOM_MIN} onClick={() => step(-1)}><Icon name="zoomOut" size={18} /></button>
      <output className="v3-zoom-level" aria-live="polite">{label}</output>
      <button type="button" className="v3-icon-button" aria-label={zoomInLabel} title={zoomInLabel} aria-keyshortcuts={keys?.in}
        disabled={zoom.scale >= ZOOM_MAX} onClick={() => step(1)}><Icon name="zoomIn" size={18} /></button>
      <button type="button" className="v3-button v3-small v3-quiet" aria-keyshortcuts={keys?.fit}
        disabled={zoom.scale <= ZOOM_MIN} onClick={() => onZoom(FIT)}><Icon name="fit" /><span>{fitLabel}</span></button>
    </div>
  );
}
