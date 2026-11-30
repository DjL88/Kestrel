/**
 * Pencil, stylus, finger and mouse, through Pointer Events, for the places that paint (brush areas, spot heal).
 *
 * - `pointerType` tells a pen from a finger from a mouse. A pen paints; a finger keeps moving and zooming the photo.
 * - Pressure sets the brush: a firmer press is a bigger, stronger brush. Mouse and finger use the brush as set, because
 *   their "pressure" is not a real reading (a mouse reports 0.5 whenever a button is down).
 * - Hover (a pen near the screen, no contact, where the device reports it) shows the brush outline before painting.
 * - Palm rejection: while a pen is on the screen, and for a moment after it lifts, touches are ignored, and touches that
 *   were already down when the pen arrived are cancelled (a resting palm never pans or paints).
 * - The eraser end of a stylus, or its barrel button held, erases instead of painting.
 * - Pencil double-tap is not exposed to web pages, so the brush/erase toggle stays on a button and a key.
 * Pure rules first (unit-tested), then the React hook that applies them to one element.
 */
import { useEffect, useRef, type RefObject } from 'react';

export type PointerKind = 'pen' | 'touch' | 'mouse';

export interface PointerLike {
  pointerType: string;
  pointerId: number;
  pressure?: number;
  button?: number;
  buttons?: number;
}

export function pointerKind(event: Pick<PointerLike, 'pointerType'>): PointerKind {
  return event.pointerType === 'pen' ? 'pen' : event.pointerType === 'touch' ? 'touch' : 'mouse';
}

export interface BrushFeel { size: number; flow: number }

/** Pressure to brush: 35% to 160% of the size and 40% to 100% of the flow across the pen's range. */
export const PRESSURE_SIZE = [0.35, 1.6] as const;
export const PRESSURE_FLOW = [0.4, 1] as const;

export function brushFromPressure(kind: PointerKind, pressure: number | undefined, base: BrushFeel): BrushFeel {
  if (kind !== 'pen') return { ...base };
  // A pen in contact that reports 0 (some drivers on the first event) is treated as a medium press, never as nothing.
  const p = typeof pressure === 'number' && pressure > 0 ? Math.min(1, pressure) : 0.5;
  const lerp = ([a, b]: readonly [number, number]) => a + (b - a) * p;
  return { size: base.size * lerp(PRESSURE_SIZE), flow: Math.min(1, base.flow * lerp(PRESSURE_FLOW)) };
}

/** The eraser end (button 5, buttons bit 32) or the barrel button (button 2, buttons bit 2) of a pen. */
export function penErases(event: PointerLike): boolean {
  if (pointerKind(event) !== 'pen') return false;
  const buttons = event.buttons ?? 0;
  return event.button === 5 || event.button === 2 || (buttons & 32) !== 0 || (buttons & 2) !== 0;
}

/** A pen near the screen but not touching it. */
export function isPenHover(event: PointerLike): boolean {
  return pointerKind(event) === 'pen' && (event.buttons ?? 0) === 0;
}

/** How long touches stay ignored after the pen lifts (a palm is often still resting). */
export const PALM_GRACE_MS = 400;

export interface PalmState {
  penId: number | null;
  penUpAt: number;
  /** Touches being followed (allowed). */
  touches: ReadonlySet<number>;
  /** Touches being ignored until they lift. */
  ignored: ReadonlySet<number>;
}

export const EMPTY_PALM: PalmState = { penId: null, penUpAt: Number.NEGATIVE_INFINITY, touches: new Set(), ignored: new Set() };

export interface PalmEvent { phase: 'down' | 'move' | 'up' | 'cancel'; kind: PointerKind; pointerId: number; time: number }

export interface PalmResult {
  state: PalmState;
  /** Whether this event should reach the photo. */
  accept: boolean;
  /** Touches to cancel now (they were down when the pen arrived). */
  cancel: number[];
}

export function palmFilter(state: PalmState, event: PalmEvent): PalmResult {
  const touches = new Set(state.touches);
  const ignored = new Set(state.ignored);
  if (event.kind === 'pen') {
    if (event.phase === 'down') {
      const cancel = [...touches];
      for (const id of cancel) ignored.add(id);
      return { state: { penId: event.pointerId, penUpAt: state.penUpAt, touches: new Set(), ignored }, accept: true, cancel };
    }
    if ((event.phase === 'up' || event.phase === 'cancel') && state.penId === event.pointerId) {
      return { state: { ...state, penId: null, penUpAt: event.time }, accept: true, cancel: [] };
    }
    return { state, accept: true, cancel: [] };
  }
  if (event.kind === 'touch') {
    if (event.phase === 'down') {
      const blocked = state.penId !== null || event.time - state.penUpAt < PALM_GRACE_MS;
      if (blocked) ignored.add(event.pointerId); else touches.add(event.pointerId);
      return { state: { ...state, touches, ignored }, accept: !blocked, cancel: [] };
    }
    const wasIgnored = ignored.has(event.pointerId);
    if (event.phase === 'up' || event.phase === 'cancel') {
      ignored.delete(event.pointerId);
      touches.delete(event.pointerId);
      return { state: { ...state, touches, ignored }, accept: !wasIgnored, cancel: [] };
    }
    return { state, accept: !wasIgnored, cancel: [] };
  }
  return { state, accept: true, cancel: [] };
}

// ---------------------------------------------------------------- the last kind of input, for Settings and CSS

let lastKind: PointerKind | null = null;
const kindListeners = new Set<() => void>();

/** The kind of the last pointer press anywhere on the page (null before the first). */
export function lastPointerKind(): PointerKind | null { return lastKind; }

export function subscribePointerKind(listener: () => void): () => void {
  kindListeners.add(listener);
  return () => kindListeners.delete(listener);
}

/** Follows the last pointer press; the shell puts it on the root as `data-input`, so pen and touch get 48 px targets. */
export function trackPointerKind(root: Document = document): () => void {
  const down = (event: PointerEvent) => {
    const kind = pointerKind(event);
    if (kind === lastKind) return;
    lastKind = kind;
    for (const listener of kindListeners) listener();
  };
  root.addEventListener('pointerdown', down, true);
  return () => root.removeEventListener('pointerdown', down, true);
}

// ---------------------------------------------------------------- the hook

export interface PenPoint { x: number; y: number; feel: BrushFeel; erase: boolean; kind: PointerKind }

export interface PenSurfaceHandlers {
  /** The brush as set (size in CSS px, flow 0..1). */
  brush: () => BrushFeel;
  /** Mouse paints too when true (desktop brush); touch never paints when a pen has been seen on this surface. */
  mousePaints?: boolean;
  onStrokeStart?: (point: PenPoint) => void;
  onStrokeMove?: (point: PenPoint) => void;
  onStrokeEnd?: (point: PenPoint | null) => void;
  /** Pen hover for the brush outline; null when it leaves. */
  onHover?: (point: { x: number; y: number; feel: BrushFeel } | null) => void;
  /** Touches the palm filter let through (pan and zoom stay with the photo's own gesture code). */
  onTouch?: (event: PointerEvent) => void;
}

/**
 * Applies the rules to one element: pen (and mouse when `mousePaints`) strokes, pen hover, and palm rejection.
 * The element should set `touch-action: none` so the browser does not scroll while painting.
 */
export function usePenSurface(ref: RefObject<HTMLElement | null>, handlers: PenSurfaceHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let palm = EMPTY_PALM;
    let stroke: number | null = null;
    const point = (event: PointerEvent): PenPoint => {
      const box = element.getBoundingClientRect();
      const kind = pointerKind(event);
      return { x: event.clientX - box.left, y: event.clientY - box.top, kind, erase: penErases(event),
        feel: brushFromPressure(kind, event.pressure, latest.current.brush()) };
    };
    const paints = (kind: PointerKind) => kind === 'pen' || (kind === 'mouse' && latest.current.mousePaints === true);
    // Where each touch started, so a touch the pen cancels is told so at the element that is following it.
    const touchTargets = new Map<number, EventTarget>();
    const ours = new WeakSet<Event>();
    const filter = (event: PointerEvent, phase: PalmEvent['phase']) => {
      if (pointerKind(event) === 'touch' && phase === 'down' && event.target) touchTargets.set(event.pointerId, event.target);
      const result = palmFilter(palm, { phase, kind: pointerKind(event), pointerId: event.pointerId, time: event.timeStamp });
      palm = result.state;
      for (const id of result.cancel) {
        const cancel = new PointerEvent('pointercancel', { pointerId: id, pointerType: 'touch', bubbles: true });
        ours.add(cancel);
        (touchTargets.get(id) ?? element).dispatchEvent(cancel);
      }
      if (phase === 'up' || phase === 'cancel') touchTargets.delete(event.pointerId);
      return result.accept;
    };
    const down = (event: PointerEvent) => {
      if (ours.has(event)) return;
      if (!filter(event, 'down')) { event.stopImmediatePropagation(); event.preventDefault(); return; }
      const kind = pointerKind(event);
      if (kind === 'touch') { latest.current.onTouch?.(event); return; }
      if (!paints(kind) || stroke !== null) return;
      stroke = event.pointerId;
      element.setPointerCapture?.(event.pointerId);
      latest.current.onHover?.(null);
      latest.current.onStrokeStart?.(point(event));
    };
    const move = (event: PointerEvent) => {
      if (!filter(event, 'move')) { event.stopImmediatePropagation(); return; }
      const kind = pointerKind(event);
      if (kind === 'touch') { latest.current.onTouch?.(event); return; }
      if (stroke === event.pointerId) { latest.current.onStrokeMove?.(point(event)); return; }
      if (isPenHover(event)) {
        const p = point(event);
        latest.current.onHover?.({ x: p.x, y: p.y, feel: brushFromPressure('pen', 0.5, latest.current.brush()) });
      }
    };
    const end = (phase: 'up' | 'cancel') => (event: PointerEvent) => {
      if (ours.has(event)) return; // the cancel we sent reaches the element following that touch
      const accepted = filter(event, phase);
      if (pointerKind(event) === 'touch') { if (accepted) latest.current.onTouch?.(event); else event.stopImmediatePropagation(); return; }
      if (stroke !== event.pointerId) return;
      stroke = null;
      latest.current.onStrokeEnd?.(phase === 'up' ? point(event) : null);
    };
    const up = end('up');
    const cancel = end('cancel');
    const leave = (event: PointerEvent) => { if (pointerKind(event) === 'pen' && stroke === null) latest.current.onHover?.(null); };
    element.addEventListener('pointerdown', down, true);
    element.addEventListener('pointermove', move, true);
    element.addEventListener('pointerup', up, true);
    element.addEventListener('pointercancel', cancel, true);
    element.addEventListener('pointerleave', leave, true);
    return () => {
      element.removeEventListener('pointerdown', down, true);
      element.removeEventListener('pointermove', move, true);
      element.removeEventListener('pointerup', up, true);
      element.removeEventListener('pointercancel', cancel, true);
      element.removeEventListener('pointerleave', leave, true);
    };
  }, [ref]);
}
