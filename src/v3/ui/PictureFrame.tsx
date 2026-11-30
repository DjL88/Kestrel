/**
 * A picture the person can handle directly, the same on Choose (large view) and Edit best:
 * - swipe left or right for the next or previous photo (touch and pen; mouse users have the buttons and arrow keys);
 * - pinch, or Ctrl + wheel (a laptop trackpad pinch), to zoom up to 400%; drag to move round a zoomed photo;
 * - double-tap (double-click with a mouse) for 200% and back to fit;
 * - press and hold to see the before picture, where the screen offers one (release to go back).
 * Nothing is drawn over the picture: zoom level, Before/After and hints are shown by the caller beside it.
 * The maths is in `gestures.ts`; this file only turns pointer events into it.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  DOUBLE_TAP_MS, HOLD_MS, ZOOM_DOUBLE_TAP, ZOOM_MAX, ZOOM_MIN, clampPan, clampZoom, classifySwipe, pinchScale, wheelScale,
  withinSlop, zoomAbout, zoomStep, type Pan,
} from './gestures';
import { Icon } from './Icons';

export interface Zoom { scale: number; pan: Pan }
export const FIT: Zoom = { scale: 1, pan: { x: 0, y: 0 } };

/** Zoom state that goes back to fit whenever `key` changes (a new photo always opens fitted). */
export function useZoom(key: string | null): [Zoom, (next: Zoom | ((current: Zoom) => Zoom)) => void] {
  const [zoom, setZoom] = useState<{ key: string | null; value: Zoom }>({ key, value: FIT });
  const value = zoom.key === key ? zoom.value : FIT;
  const set = useCallback((next: Zoom | ((current: Zoom) => Zoom)) => {
    setZoom((current) => {
      const base = current.key === key ? current.value : FIT;
      return { key, value: typeof next === 'function' ? next(base) : next };
    });
  }, [key]);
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
  panStart: Pan;
  lastTap: { t: number; x: number; y: number } | null;
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export function PictureFrame({ zoom, onZoom, onSwipe, onHold, className = '', busy, aspect, children }: {
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  onSwipe?: (direction: 'next' | 'previous') => void;
  onHold?: (on: boolean) => void;
  className?: string;
  busy?: boolean;
  /** The picture's width / height, so a phone can size the frame to the photo instead of leaving empty bands. */
  aspect?: number;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const track = useRef<Track>({
    pointers: new Map(), start: null, multi: false, moved: false, holding: false, holdTimer: 0, pinch: null,
    panStart: { x: 0, y: 0 }, lastTap: null,
  });
  // How far the picture follows a sideways finger before it lets go (a hint that a swipe is coming), px.
  const [slide, setSlide] = useState(0);
  const latest = useRef({ zoom, onZoom, onSwipe, onHold });
  latest.current = { zoom, onZoom, onSwipe, onHold };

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
    const s = clampZoom(scale);
    latest.current.onZoom({ scale: s, pan: s <= ZOOM_MIN ? { x: 0, y: 0 } : clampPan(pan, s, box.width, box.height) });
  }, []);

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
      if (!event.ctrlKey) return;
      event.preventDefault();
      const { zoom: current } = latest.current;
      const next = wheelScale(current.scale, event.deltaY);
      apply(next, zoomAbout(current.pan, current.scale, next, fromCentre(event.clientX, event.clientY)));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [apply]);

  useEffect(() => () => window.clearTimeout(track.current.holdTimer), []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const t = track.current;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    t.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (t.pointers.size === 1) {
      t.start = { x: event.clientX, y: event.clientY, t: event.timeStamp, type: event.pointerType };
      t.multi = false;
      t.moved = false;
      t.panStart = latest.current.zoom.pan;
      window.clearTimeout(t.holdTimer);
      if (latest.current.onHold) {
        t.holdTimer = window.setTimeout(() => {
          if (t.pointers.size === 1 && !t.moved && !t.multi) { t.holding = true; latest.current.onHold?.(true); }
        }, HOLD_MS);
      }
    } else if (t.pointers.size === 2) {
      t.multi = true;
      endHold();
      setSlide(0);
      const [a, b] = [...t.pointers.values()];
      const { zoom: current } = latest.current;
      t.pinch = { distance: distance(a, b), scale: current.scale, mid: fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2), pan: current.pan };
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const t = track.current;
    if (!t.pointers.has(event.pointerId)) return;
    t.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (t.pointers.size >= 2 && t.pinch) {
      const [a, b] = [...t.pointers.values()];
      const next = pinchScale(t.pinch.scale, t.pinch.distance, distance(a, b));
      const mid = fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2);
      const about = zoomAbout(t.pinch.pan, t.pinch.scale, next, t.pinch.mid);
      apply(next, { x: about.x + (mid.x - t.pinch.mid.x), y: about.y + (mid.y - t.pinch.mid.y) });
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
    const { zoom: current } = latest.current;
    if (current.scale > ZOOM_MIN) {
      if (t.moved) apply(current.scale, { x: t.panStart.x + dx, y: t.panStart.y + dy });
    } else if (latest.current.onSwipe && t.start.type !== 'mouse' && t.moved && Math.abs(dx) > Math.abs(dy)) {
      setSlide(Math.max(-48, Math.min(48, dx * 0.35)));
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
      t.panStart = latest.current.zoom.pan;
      return;
    }
    if (t.pointers.size > 0) return;
    const start = t.start;
    const wasHolding = t.holding;
    endHold();
    setSlide(0);
    t.pinch = null;
    if (cancelled || !start || t.multi || wasHolding) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const ms = event.timeStamp - start.t;
    const { zoom: current, onSwipe } = latest.current;
    if (start.type !== 'mouse' && current.scale <= ZOOM_MIN && onSwipe) {
      const swipe = classifySwipe(dx, dy, ms);
      if (swipe) { onSwipe(swipe); t.lastTap = null; return; }
    }
    // A double-tap (touch and pen) zooms to 200% about the finger, or back to fit. Mice use double-click below.
    if (start.type !== 'mouse' && withinSlop(dx, dy) && ms < 300) {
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
    const { zoom: current } = latest.current;
    if (current.scale > ZOOM_MIN) apply(ZOOM_MIN, { x: 0, y: 0 });
    else apply(ZOOM_DOUBLE_TAP, zoomAbout(current.pan, current.scale, ZOOM_DOUBLE_TAP, fromCentre(x, y)));
  };

  const zoomed = zoom.scale > ZOOM_MIN;
  const x = zoomed ? zoom.pan.x : slide;
  const y = zoomed ? zoom.pan.y : 0;
  return (
    <div
      ref={frame}
      className={`v3-frame${zoomed ? ' is-zoomed' : ''} ${className}`}
      aria-busy={busy}
      style={{ touchAction: zoomed ? 'none' : 'pan-y', ...(aspect && Number.isFinite(aspect) ? { ['--v3-aspect' as string]: String(aspect) } : {}) }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => onPointerEnd(event, false)}
      onPointerCancel={(event) => onPointerEnd(event, true)}
      onLostPointerCapture={(event) => onPointerEnd(event, true)}
      onDoubleClick={(event) => toggleZoom(event.clientX, event.clientY)}
      onContextMenu={(event) => { if (onHold) event.preventDefault(); }}
      onDragStart={(event) => event.preventDefault()}
    >
      <div className="v3-zoom-layer" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom.scale})` }}>
        {children}
      </div>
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
